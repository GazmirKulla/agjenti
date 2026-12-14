import { applyEvent, keepAfterDrop, photoEvent, photoItemId, ResponseQueue, seedEvents, spokenTurns, withSpeakers, type ServerEvent, type Speaker, type Turn } from "./conversation";

export type LiveStatus = "idle" | "connecting" | "listening" | "paused" | "reconnecting";
export type LiveError = "microphone_denied" | "microphone_missing" | "unsupported" | "unauthorized" | "rate_limited" | "unavailable" | "response_failed";
export type LiveState = { status: LiveStatus; speaking: boolean; turns: Turn[]; error: LiveError | null;
  /** Photos not given to the model yet: they wait for Resume or for the call to come back. */
  waiting: string[] };
export const IDLE: LiveState = { status: "idle", speaking: false, turns: [], error: null, waiting: [] };

const ENDPOINT = "/api/live-assistant/session";
const SPEAKERS_ENDPOINT = "/api/live-assistant/speakers";
const CONNECT_TIMEOUT_MS = 15_000;
/** A "disconnected" peer often recovers by itself; after this long the call is reopened. */
const DISCONNECT_GRACE_MS = 4_000;
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 8_000];
/** A call that lasted this long counts as healthy, so a later drop starts the retries over. */
const HEALTHY_MS = 30_000;

/** A failure that trying again would not fix. */
class Refused extends Error {
  constructor(readonly code: LiveError) { super(code); }
}
type Call = { peer: RTCPeerConnection; channel: RTCDataChannel; queue: ResponseQueue; items: Set<string>; dropped: Set<string>; dropNext: boolean; openedAt: number;
  /** Photos given to this call that it has not confirmed, by item id; `fresh` ones were not in the conversation before. */
  unconfirmed: Map<string, { id: string; fresh: boolean }>;
  /** A response is to be asked for once every photo is confirmed. */
  ask: boolean };

/**
 * One live session in the browser: the microphone, the WebRTC call to OpenAI, and the conversation in memory. A lost
 * call (network, or the 60-minute limit of a Realtime session) is reopened with the conversation so far.
 */
export class LiveClient {
  private state = IDLE;
  private stream: MediaStream | null = null;
  private call: Call | null = null;
  /** Names the current attempt to connect; an older one that is still waiting for something is abandoned. */
  private current = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Who speaks is judged one request at a time; speech that comes meanwhile asks for one more. */
  private judging: "no" | "yes" | "again" = "no";
  private wakeLock: WakeLockSentinel | null = null;
  /** The photos of this conversation as data URLs; a reopened call gets them again. */
  private photos = new Map<string, string>();
  /** The lost call had something without an answer that the order of the turns does not show. */
  private owed = false;

  constructor(private readonly onChange: (state: LiveState) => void, private readonly onPhoto: (id: string, state: "sent" | "failed") => void = () => undefined) {}

  async start() {
    if (this.state.status !== "idle") return;
    this.attempt = 0;
    this.photos.clear();
    this.owed = false;
    this.set({ ...IDLE, status: "connecting" });
    window.addEventListener("online", this.onOnline);
    document.addEventListener("visibilitychange", this.onVisible);
    void this.keepAwake();
    await this.connect();
  }

  /** The microphone stays with the page but sends silence: nothing said during a pause leaves the device. */
  pause() {
    if (this.state.status !== "listening" && this.state.status !== "reconnecting") return;
    clearTimeout(this.retryTimer);
    this.setMicrophone(false);
    this.set({ status: "paused", speaking: false });
  }

  resume() {
    if (this.state.status !== "paused") return;
    this.attempt = 0;
    if (this.call?.channel.readyState === "open" && this.microphoneLive()) {
      this.setMicrophone(true);
      this.set({ status: "listening", error: null });
      this.givePhotos();
      return;
    }
    this.hangUp();
    this.set({ status: "reconnecting", error: null });
    void this.connect();
  }

  /** Adds a photo to the conversation; the same id is added once. During a pause it waits. */
  addPhoto(id: string, image: string) {
    if (this.state.status === "idle" || this.photos.has(id)) return;
    this.photos.set(id, image);
    this.set({ waiting: [...this.state.waiting, id] });
    this.givePhotos();
  }

  /** The photo as this device holds it; it stays after Stop, when the server has forgotten it. */
  photo(id: string) { return this.photos.get(id) ?? ""; }

  /** Gives the waiting photos to the model. One response covers them all, once the call has confirmed each. */
  private givePhotos() {
    const call = this.call;
    if (this.state.status !== "listening" || call?.channel.readyState !== "open" || !this.state.waiting.length) return;
    const given = this.state.waiting;
    for (const id of given) {
      const item = photoItemId(id);
      call.unconfirmed.set(item, { id, fresh: true });
      call.items.add(item);
    }
    this.set({ waiting: [], turns: [...this.state.turns, ...given.map(id => ({ id: photoItemId(id), role: "user" as const, text: "", done: true, photo: id }))] });
    for (const id of given) {
      try { this.send(call, photoEvent(id, this.photos.get(id)!)); }
      catch { this.photoAnswered(call, photoItemId(id), false); }
    }
  }

  /** The call took the photo or refused it. */
  private photoAnswered(call: Call, item: string, taken: boolean) {
    const photo = call.unconfirmed.get(item);
    if (!photo) return;
    const { id } = photo;
    call.unconfirmed.delete(item);
    if (taken) call.ask ||= photo.fresh;
    else {
      this.photos.delete(id);
      this.set({ turns: this.state.turns.filter(turn => turn.photo !== id) });
    }
    this.onPhoto(id, taken ? "sent" : "failed");
    if (call.unconfirmed.size || !call.ask) return;
    call.ask = false;
    call.queue.request();
  }

  /** Ends the session and releases the microphone. What was written stays on screen until Clear or the next Start. */
  stop(error: LiveError | null = null) {
    clearTimeout(this.retryTimer);
    window.removeEventListener("online", this.onOnline);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.hangUp();
    this.releaseMicrophone();
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
    this.set({ status: "idle", speaking: false, error, turns: keepAfterDrop(this.state.turns), waiting: [] });
  }

  /** Forgets the conversation, here and in the running call; listening goes on. */
  clear() {
    const call = this.call;
    if (call?.channel.readyState === "open") {
      if (call.queue.clear()) {
        call.dropNext = true;
        this.send(call, { type: "response.cancel" });
      }
      this.send(call, { type: "input_audio_buffer.clear" });
      for (const id of call.items) {
        call.dropped.add(id);
        this.send(call, { type: "conversation.item.delete", item_id: id });
      }
      call.items.clear();
    }
    call?.unconfirmed.clear();
    if (call) call.ask = false;
    this.owed = false;
    this.photos.clear();
    this.set({ turns: [], error: null, waiting: [] });
  }

  private set(change: Partial<LiveState>) {
    this.state = { ...this.state, ...change };
    this.onChange(this.state);
  }

  private async connect() {
    const id = ++this.current;
    try {
      const track = await this.microphone(id);
      if (id === this.current) await this.open(track, id);
    } catch (error) {
      if (id !== this.current) return;
      if (error instanceof Refused) this.stop(error.code);
      else this.lost();
    }
  }

  private microphoneLive() {
    return this.stream?.getAudioTracks()[0]?.readyState === "live";
  }

  private async microphone(id: number): Promise<MediaStreamTrack> {
    // A phone call or an unplugged headset ends the track; the next call then asks for the microphone again.
    if (this.stream && this.microphoneLive()) return this.stream.getAudioTracks()[0];
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") throw new Refused("unsupported");
    this.releaseMicrophone();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      throw new Refused(error instanceof DOMException && error.name === "NotAllowedError" ? "microphone_denied" : "microphone_missing");
    }
    // Stopped while the browser was asking: the microphone must not stay on.
    if (id !== this.current) stream.getTracks().forEach(track => track.stop());
    else this.stream = stream;
    const track = stream.getAudioTracks()[0];
    track.enabled = this.state.status !== "paused";
    track.addEventListener("ended", () => { if (this.stream === stream) this.lost(); });
    return track;
  }

  private async open(track: MediaStreamTrack, id: number) {
    const peer = new RTCPeerConnection();
    const channel = peer.createDataChannel("oai-events");
    const call: Call = { peer, channel, queue: new ResponseQueue(event => this.send(call, event)), items: new Set(), dropped: new Set(), dropNext: false, openedAt: Date.now(), unconfirmed: new Map(), ask: false };
    this.call = call;
    // Not a send-only transceiver: the Realtime API answers that as "inactive" and no audio is sent. The session is
    // text only (LIVE_SESSION), and the page plays no audio track.
    peer.addTrack(track, this.stream!);

    const opened = new Promise<void>((resolve, reject) => {
      channel.addEventListener("open", () => resolve(), { once: true });
      channel.addEventListener("close", () => reject(new Error("closed")), { once: true });
      setTimeout(() => reject(new Error("timeout")), CONNECT_TIMEOUT_MS);
    });
    // The offer may fail first; this rejection is then already handled.
    opened.catch(() => undefined);
    channel.addEventListener("message", message => this.receive(call, message.data));

    await peer.setLocalDescription();
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/sdp" },
      body: peer.localDescription!.sdp,
      signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Refused("unauthorized");
      if (response.status === 429) throw new Refused("rate_limited");
      if (response.status === 501) throw new Refused("unavailable");
      throw new Error(`http_${response.status}`);
    }
    const sdp = await response.text();
    if (id !== this.current) return;
    await peer.setRemoteDescription({ type: "answer", sdp });
    await opened;
    if (id !== this.current) return;

    call.openedAt = Date.now();
    channel.addEventListener("close", () => this.lost(call));
    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "failed") this.lost(call);
      if (peer.connectionState === "disconnected")
        setTimeout(() => { if (peer.connectionState === "disconnected") this.lost(call); }, DISCONNECT_GRACE_MS);
    });
    const { turns, status } = this.state;
    for (const turn of turns) if (turn.photo) call.unconfirmed.set(photoItemId(turn.photo), { id: turn.photo, fresh: false });
    for (const event of seedEvents(turns, this.photos)) this.send(call, event);
    // The last thing said was never answered: the call dropped first. With photos, their confirmation asks for it.
    call.ask = this.owed || turns.at(-1)?.role === "user";
    this.owed = false;
    if (call.ask && !call.unconfirmed.size) { call.ask = false; call.queue.request(); }
    if (status !== "paused") this.set({ status: "listening", error: null });
    this.givePhotos();
  }

  private send(call: Call, event: object) {
    if (call.channel.readyState === "open") call.channel.send(JSON.stringify(event));
  }

  private receive(call: Call, data: unknown) {
    if (call !== this.call || typeof data !== "string") return;
    let event: ServerEvent;
    try { event = JSON.parse(data) as ServerEvent; } catch { return; }

    // After Clear: the cancelled response and the deleted turns may still send events.
    const response = event.response_id ?? event.response?.id;
    if (call.dropNext && response) { call.dropped.add(response); call.dropNext = false; }
    const gone = [response, event.item_id, event.item?.id].some(id => id !== undefined && call.dropped.has(id));

    call.queue.handle(event);
    const item = event.item?.id ?? event.item_id;
    if (item && !call.dropped.has(item)) {
      if (gone) {
        // An answer that began before Clear: remove it from the call too.
        call.dropped.add(item);
        this.send(call, { type: "conversation.item.delete", item_id: item });
      } else call.items.add(item);
    }
    if (gone) return;
    if (event.type === "conversation.item.added" && item) this.photoAnswered(call, item, true);
    if (event.type === "error" && event.error?.event_id) this.photoAnswered(call, event.error.event_id, false);

    if (event.type === "input_audio_buffer.speech_started" && this.state.status === "listening") this.set({ speaking: true });
    else if (event.type === "input_audio_buffer.speech_stopped") this.set({ speaking: false });
    else if (event.type === "response.done" && event.response?.status === "failed") this.set({ error: "response_failed" });
    else {
      const turns = applyEvent(this.state.turns, event);
      if (turns !== this.state.turns) this.set({ turns, ...(event.type === "response.output_text.delta" ? { error: null } : {}) });
      if (event.type === "conversation.item.input_audio_transcription.completed") void this.judgeSpeakers();
    }
  }

  /** Marks who asks and who answers. Without an answer the turns keep what they had; the next thing said asks again. */
  private async judgeSpeakers() {
    if (this.judging !== "no") { this.judging = "again"; return; }
    const judged = spokenTurns(this.state.turns);
    if (!judged.length) return;
    this.judging = "yes";
    try {
      const response = await fetch(SPEAKERS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utterances: judged.map(turn => turn.text.trim().slice(0, 4_000)) }),
        signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      });
      if (response.ok) {
        const { speakers } = await response.json() as { speakers: Speaker[] };
        this.set({ turns: withSpeakers(this.state.turns, judged, speakers) });
      }
    } catch { /* Listening and answering do not depend on it. */ }
    const again = (this.judging as string) === "again";
    this.judging = "no";
    if (again) void this.judgeSpeakers();
  }

  /** The call is gone: reopen it after a short wait, unless the session is paused (resuming reopens it). */
  private lost(call: Call | null = this.call) {
    if (this.state.status === "idle" || call !== this.call) return;
    if (call && call.channel.readyState !== "connecting" && Date.now() - call.openedAt > HEALTHY_MS) this.attempt = 0;
    if (call) this.owed ||= call.queue.owes || [...call.unconfirmed.values()].some(photo => photo.fresh);
    this.hangUp();
    const turns = keepAfterDrop(this.state.turns);
    if (this.state.status === "paused") return this.set({ turns, speaking: false });
    const delay = RETRY_DELAYS_MS[this.attempt++];
    if (delay === undefined) return this.stop("unavailable");
    this.set({ status: "reconnecting", speaking: false, turns });
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private hangUp() {
    this.current++;
    const call = this.call;
    this.call = null;
    call?.channel.close();
    call?.peer.close();
  }

  private setMicrophone(enabled: boolean) {
    this.stream?.getAudioTracks().forEach(track => { track.enabled = enabled; });
  }

  private releaseMicrophone() {
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach(track => track.stop());
  }

  private onOnline = () => {
    // Back online while waiting to retry: no need to wait longer.
    if (this.state.status !== "reconnecting" || this.call) return;
    clearTimeout(this.retryTimer);
    void this.connect();
  };

  private onVisible = () => { if (document.visibilityState === "visible") void this.keepAwake(); };

  /** A locked phone stops the microphone. Not every browser can keep the screen on, and it may refuse. */
  private async keepAwake() {
    try {
      const lock = await navigator.wakeLock?.request("screen");
      if (this.state.status === "idle") await lock?.release();
      else this.wakeLock = lock ?? null;
    } catch { /* The session works without it. */ }
  }
}
