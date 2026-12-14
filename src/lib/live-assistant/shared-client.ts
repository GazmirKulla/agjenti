import type { LiveClient, LiveState } from "./client";
import type { Report, SharedEvent, SharedPhoto, SharedTurn } from "./shared";

const API = "/api/live-assistant/shared";
const HOST_HEADER = "x-live-host";
/** The server writes at least every 8 seconds; silence longer than this is a lost connection. */
const SILENCE_MS = 20_000;
const REPORT_EVERY_MS = 250;
const HEARTBEAT_MS = 10_000;

export const photoUrl = (token: string, id: string) => `${API}/${token}/photos/${id}`;
const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Reads the session's events until it ends, is refused, or `signal` aborts; a lost connection is opened again. */
async function follow(token: string, headers: HeadersInit, signal: AbortSignal, on: { event: (event: SharedEvent) => void; missing: () => Promise<boolean>; connected: (yes: boolean) => void }) {
  while (!signal.aborted) {
    const attempt = new AbortController();
    const abort = () => attempt.abort();
    signal.addEventListener("abort", abort, { once: true });
    let silence = setTimeout(abort, SILENCE_MS);
    try {
      const response = await fetch(`${API}/${token}`, { headers, signal: attempt.signal, cache: "no-store" });
      if (response.status === 404 || response.status === 403) { if (!(await on.missing())) return; }
      else if (response.ok && response.body) {
        on.connected(true);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        for (let rest = ""; ;) {
          const { value, done } = await reader.read();
          if (done) break;
          clearTimeout(silence);
          silence = setTimeout(abort, SILENCE_MS);
          const lines = (rest + value).split("\n");
          rest = lines.pop()!;
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line) as SharedEvent;
            on.event(event);
            if (event.type === "ended") return;
          }
        }
      }
    } catch { /* Lost: opened again below. */ }
    finally { clearTimeout(silence); signal.removeEventListener("abort", abort); }
    if (signal.aborted) return;
    on.connected(false);
    await wait(1_500);
  }
}

/** The main device's side: reports the conversation, and carries out the partner's commands and photos. */
export class HostShare {
  readonly token = secret();
  private readonly hostKey = secret();
  private readonly over = new AbortController();
  private state: LiveState | null = null;
  /** The turns the server has, as they were when reported. */
  private reported = new Map<string, SharedTurn>();
  private photos = new Map<string, "fetching" | "held" | "sent" | "failed" | "gone">();
  private applied = 0;
  private acted = false;
  private carrying: { seq: number; want: "pause" | "resume" } | null = null;
  private dirty = false;

  /** `onPartners` gets how many partners are connected, or null when the link could not be opened. */
  constructor(private readonly client: LiveClient, private readonly onPartners: (count: number | null) => void) {
    void this.run();
  }

  /** Every change of the live session. Leaving it (Stop) ends the room. */
  update(state: LiveState) {
    if (this.over.signal.aborted) return;
    if (state.status === "idle") {
      this.over.abort();
      void fetch(`${API}/${this.token}`, { method: "DELETE", headers: { [HOST_HEADER]: this.hostKey }, keepalive: true }).catch(() => undefined);
      return;
    }
    this.state = state;
    if (this.carrying && (this.carrying.want === "pause" ? state.status === "paused" : state.status === "listening")) {
      this.applied = this.carrying.seq;
      this.carrying = null;
    }
    this.dirty = true;
  }

  /** The main person pressed Pause or Resume here: it goes before any command not yet carried out. */
  actedHere() {
    this.carrying = null;
    this.acted = true;
    this.dirty = true;
  }

  /** The conversation was cleared here: the server forgets its photos too. */
  cleared() {
    for (const id of this.photos.keys()) this.photos.set(id, "gone");
    this.dirty = true;
  }

  photoDone(id: string, state: "sent" | "failed") {
    if (this.photos.get(id) === "gone") return;
    this.photos.set(id, state);
    this.dirty = true;
  }

  private async run() {
    await this.open();
    void follow(this.token, { [HOST_HEADER]: this.hostKey }, this.over.signal, { event: event => this.receive(event), missing: () => this.open(), connected: () => undefined });
    for (let last = 0; !this.over.signal.aborted; await wait(REPORT_EVERY_MS)) {
      if (!this.dirty && Date.now() - last < HEARTBEAT_MS) continue;
      last = Date.now();
      await this.report();
    }
  }

  /** True when the room is there to follow (again). The server may have restarted: it then gets everything anew. */
  private async open(): Promise<boolean> {
    try {
      const response = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: this.token, hostKey: this.hostKey }) });
      if (response.ok) { this.reported.clear(); this.dirty = true; }
      if (response.ok || response.status >= 500) return true;
      this.onPartners(null);
      return false;
    } catch { return true; }
  }

  private async report() {
    const state = this.state;
    if (!state || state.status === "idle") return;
    this.dirty = false;
    const acted = this.acted;
    this.acted = false;
    const turns = state.turns.filter(turn => this.reported.get(turn.id) !== turn);
    const body: Report = {
      status: state.status, speaking: state.speaking, order: state.turns.map(turn => turn.id), turns, applied: this.applied, acted,
      photos: [...this.photos].flatMap(([id, photo]) => photo === "sent" || photo === "failed" || photo === "gone" ? [{ id, state: photo }] : []),
    };
    try {
      const response = await fetch(`${API}/${this.token}`, { method: "PUT", headers: { "Content-Type": "application/json", [HOST_HEADER]: this.hostKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
      if (response.status === 404) await this.open();
      if (!response.ok) throw new Error(String(response.status));
      this.reported = new Map(state.turns.map(turn => [turn.id, turn]));
    } catch {
      // Said again with the next report; saying it twice changes nothing.
      this.acted ||= acted;
      this.dirty = true;
      await wait(1_000);
    }
  }

  private receive(event: SharedEvent) {
    if (event.type === "ended" || this.over.signal.aborted) return;
    this.onPartners(event.partners);
    const { command } = event;
    if (command.pending && command.seq > this.applied && command.seq !== this.carrying?.seq && !(this.acted && command.want === "resume")) {
      this.carrying = { seq: command.seq, want: command.want };
      if (command.want === "pause") this.client.pause(); else this.client.resume();
      // Already so: nothing changed, and that is the confirmation.
      if (this.state) this.update(this.state);
    }
    for (const photo of event.photos) if (photo.state === "waiting" && !this.photos.has(photo.id)) void this.fetchPhoto(photo.id);
  }

  private async fetchPhoto(id: string) {
    this.photos.set(id, "fetching");
    try {
      const response = await fetch(photoUrl(this.token, id), { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(String(response.status));
      const bytes = await response.blob();
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(bytes);
      });
      if (this.photos.get(id) !== "fetching") return;
      this.photos.set(id, "held");
      this.client.addPhoto(id, image);
    } catch { if (this.photos.get(id) === "fetching") this.photos.delete(id); /* The next event that lists it as waiting fetches it again. */ }
  }
}

export type PartnerState = {
  phase: "opening" | "live" | "missing" | "ended";
  /** This page has its connection to the server; `online` says the main device has one. */
  connected: boolean; online: boolean; status: Report["status"]; speaking: boolean; turns: SharedTurn[];
  command: { seq: number; want: "pause" | "resume"; pending: boolean }; photos: SharedPhoto[];
};
export const OPENING: PartnerState = { phase: "opening", connected: false, online: false, status: "connecting", speaking: false, turns: [], command: { seq: 0, want: "pause", pending: false }, photos: [] };

/** The partner's view after an event: changed turns replace their old version, and the order decides which remain. */
export function applyShared(state: PartnerState, event: SharedEvent): PartnerState {
  if (event.type === "ended") return { ...state, phase: "ended", connected: false };
  const turns = new Map((event.full ? [] : state.turns).map(turn => [turn.id, turn]));
  for (const turn of event.turns) turns.set(turn.id, turn);
  return {
    phase: "live", connected: true, online: event.online, status: event.status, speaking: event.speaking, command: event.command, photos: event.photos,
    turns: event.order.flatMap(id => turns.get(id) ?? []),
  };
}

export function followAsPartner(token: string, onChange: (change: (state: PartnerState) => PartnerState) => void) {
  const over = new AbortController();
  void follow(token, {}, over.signal, {
    event: event => onChange(state => applyShared(state, event)),
    missing: async () => {
      // The server may have just restarted: the main device opens the room again within seconds.
      let seen = false;
      onChange(state => { seen = state.phase === "live"; return seen ? { ...state, connected: false, online: false } : state; });
      await wait(3_000);
      const again = await fetch(`${API}/${token}`, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
      void again?.body?.cancel();
      if (again && (again.status === 404 || again.status === 403)) { onChange(state => ({ ...state, phase: state.phase === "live" ? "ended" : "missing" })); return false; }
      return true;
    },
    connected: yes => onChange(state => ({ ...state, connected: yes })),
  });
  return () => over.abort();
}

export async function sendCommand(token: string, want: "pause" | "resume", base: number): Promise<boolean> {
  const response = await fetch(`${API}/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ want, base }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return Boolean(response?.ok);
}

/** Sends a photo, trying again under the same id when the answer is lost. */
export async function sendPhoto(token: string, id: string, photo: Blob): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(photoUrl(token, id), { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: photo, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (response?.ok) return true;
    if (response && response.status < 500) return false;
    await wait(1_000);
  }
  return false;
}

/** Fits one message to the model over WebRTC (256 KB in browsers, and base64 adds a third). */
const PHOTO_BYTES = 175_000;

/** The photo as a JPEG that stays readable and fits: first less quality, then fewer pixels. Drops its location data. */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const side of [1_800, 1_500, 1_200, 900]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.7, 0.55]) {
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= PHOTO_BYTES) return blob;
      }
    }
  } finally { bitmap.close(); }
  throw new Error("photo_too_large");
}
