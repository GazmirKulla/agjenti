import { z } from "zod";

/**
 * A live session seen from two devices. The main device runs the only call to OpenAI and decides what the
 * conversation is; the partner holds the link, reads it live, adds photos and asks for pause or resume.
 * Rooms live in this server's memory only: nothing is written to the database, and stopping the session removes
 * them. After a restart of the server the main device opens its room again with everything it holds.
 */
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const idSchema = z.string().min(1).max(100);
const turnSchema = z.object({
  id: idSchema, role: z.enum(["user", "assistant"]), text: z.string().max(30_000), done: z.boolean(),
  speaker: z.enum(["A", "B", "unclear"]).optional(), photo: z.uuid().optional(),
});
/** What the main device reports: only the turns that changed, and the order of all of them. */
export const reportSchema = z.object({
  status: z.enum(["connecting", "listening", "paused", "reconnecting"]),
  speaking: z.boolean(),
  order: z.array(idSchema).max(3_000),
  turns: z.array(turnSchema).max(3_000),
  /** The newest command it has carried out. */
  applied: z.number().int().min(0),
  /** The main person pressed Pause or Resume there: a resume still waiting is out of date. */
  acted: z.boolean(),
  photos: z.array(z.object({ id: z.uuid(), state: z.enum(["sent", "failed", "gone"]) })).max(100),
});
export const commandSchema = z.object({ want: z.enum(["pause", "resume"]), base: z.number().int().min(0) });

export type Report = z.infer<typeof reportSchema>;
export type SharedTurn = z.infer<typeof turnSchema>;
export type Command = { seq: number; want: "pause" | "resume"; pending: boolean };
export type SharedPhoto = { id: string; state: "waiting" | "sent" | "failed" };
/** What a device receives. `turns` holds all turns when `full`, otherwise the ones that changed. */
export type SharedEvent =
  | { type: "state"; full: boolean; order: string[]; turns: SharedTurn[]; status: Report["status"]; speaking: boolean; online: boolean; partners: number; command: Command; photos: SharedPhoto[] }
  | { type: "ended" };

type Listener = { host: boolean; send: (event: SharedEvent) => void };
type Room = {
  owner: string; hostKey: string; order: string[]; turns: Map<string, SharedTurn>; status: Report["status"]; speaking: boolean;
  command: Command; commandAt: number; photos: Map<string, { state: SharedPhoto["state"]; bytes: Uint8Array<ArrayBuffer> }>; listeners: Set<Listener>; hostSeen: number; online: boolean;
};

export const MAX_PHOTO_BYTES = 200_000;
const MAX_PHOTOS = 30;
const MAX_LISTENERS = 10;
const MAX_ROOMS = 200;
const HOST_ONLINE_MS = 25_000;
/** A resume the main device did not get in time is dropped: it must never open a microphone later, by surprise. */
const RESUME_VALID_MS = 15_000;
const ROOM_IDLE_MS = 30 * 60_000;

export type Refusal = "not_found" | "forbidden" | "full" | "stale";

export function createRooms(now: () => number = Date.now) {
  const rooms = new Map<string, Room>();

  const tell = (room: Room, changed: SharedTurn[] = [], only?: Listener) => {
    const event: SharedEvent = {
      type: "state", full: Boolean(only), order: room.order, turns: only ? [...room.turns.values()] : changed, status: room.status, speaking: room.speaking,
      online: room.online, partners: [...room.listeners].filter(listener => !listener.host).length, command: room.command,
      photos: [...room.photos].map(([id, photo]) => ({ id, state: photo.state })),
    };
    // The main device wrote the conversation; it needs only the commands, the photos and who is there.
    for (const listener of only ? [only] : room.listeners) listener.send(listener.host ? { ...event, order: [], turns: [] } : event);
  };
  const close = (token: string, room: Room) => {
    rooms.delete(token);
    for (const listener of room.listeners) listener.send({ type: "ended" });
  };
  /** Time passing: the main device gone quiet, a resume nobody took, rooms left behind. */
  const tick = () => {
    for (const [token, room] of rooms) {
      if (now() - room.hostSeen > ROOM_IDLE_MS) { close(token, room); continue; }
      const online = now() - room.hostSeen < HOST_ONLINE_MS;
      const expired = room.command.pending && room.command.want === "resume" && now() - room.commandAt > RESUME_VALID_MS;
      if (expired) room.command = { ...room.command, pending: false };
      if (expired || online !== room.online) { room.online = online; tell(room); }
    }
  };
  const find = (token: string) => { tick(); return rooms.get(token); };
  const asHost = (token: string, hostKey: string): Room | Refusal => {
    const room = find(token);
    return !room ? "not_found" : room.hostKey === hostKey ? room : "forbidden";
  };

  return {
    tick,
    /** Opens the room of a person's session; opening the same one again keeps it. A person has one room at a time. */
    open(token: string, hostKey: string, owner: string): Refusal | "ok" {
      const known = find(token);
      if (known) return known.owner === owner && known.hostKey === hostKey ? "ok" : "forbidden";
      for (const [other, room] of rooms) if (room.owner === owner) close(other, room);
      if (rooms.size >= MAX_ROOMS) return "full";
      rooms.set(token, { owner, hostKey, order: [], turns: new Map(), status: "connecting", speaking: false, command: { seq: 0, want: "pause", pending: false }, commandAt: 0, photos: new Map(), listeners: new Set(), hostSeen: now(), online: true });
      return "ok";
    },
    report(token: string, hostKey: string, report: Report): Refusal | "ok" {
      const room = asHost(token, hostKey);
      if (typeof room === "string") return room;
      const known = new Set(report.order);
      for (const turn of report.turns) if (known.has(turn.id)) room.turns.set(turn.id, turn);
      for (const id of room.turns.keys()) if (!known.has(id)) room.turns.delete(id);
      for (const { id, state } of report.photos) {
        const photo = room.photos.get(id);
        if (state === "gone") room.photos.delete(id);
        else if (photo) photo.state = state;
      }
      // Numbering goes on after a restart of this server, so an old command is never taken for a new one.
      if (report.applied > room.command.seq) room.command = { ...room.command, seq: report.applied, pending: false };
      else if (room.command.pending && (report.applied === room.command.seq || (report.acted && room.command.want === "resume"))) room.command = { ...room.command, pending: false };
      Object.assign(room, { order: report.order, status: report.status, speaking: report.speaking, hostSeen: now(), online: true });
      tell(room, report.turns);
      return "ok";
    },
    end(token: string, hostKey: string): Refusal | "ok" {
      const room = asHost(token, hostKey);
      if (typeof room === "string") return room;
      close(token, room);
      return "ok";
    },
    command(token: string, { want, base }: z.infer<typeof commandSchema>): Refusal | "ok" {
      const room = find(token);
      if (!room) return "not_found";
      const { command } = room;
      // The same wish again, or what is already so, changes nothing.
      if (command.pending ? command.want === want : want === (room.status === "paused" ? "pause" : room.status === "listening" ? "resume" : null)) return "ok";
      // A resume decided before someone else's newer command is refused; a pause is always safe.
      if (want === "resume" && base !== command.seq) return "stale";
      room.command = { seq: command.seq + 1, want, pending: true };
      room.commandAt = now();
      tell(room);
      return "ok";
    },
    /** The same photo sent twice (a retry) is kept once. */
    addPhoto(token: string, id: string, bytes: Uint8Array<ArrayBuffer>): Refusal | "ok" {
      const room = find(token);
      if (!room) return "not_found";
      if (room.photos.has(id)) return "ok";
      if (room.photos.size >= MAX_PHOTOS) return "full";
      room.photos.set(id, { state: "waiting", bytes });
      tell(room);
      return "ok";
    },
    photo: (token: string, id: string) => find(token)?.photos.get(id)?.bytes ?? null,
    /** Starts with everything, then every change in order; returns how to leave. */
    listen(token: string, hostKey: string | null, send: Listener["send"]): Refusal | (() => void) {
      const room = hostKey === null ? find(token) ?? "not_found" : asHost(token, hostKey);
      if (typeof room === "string") return room;
      if (room.listeners.size >= MAX_LISTENERS) return "full";
      const listener = { host: hostKey !== null, send };
      room.listeners.add(listener);
      tell(room, [], listener);
      if (!listener.host) tell(room);
      return () => { if (room.listeners.delete(listener) && !listener.host && rooms.get(token) === room) tell(room); };
    },
  };
}

/** A JPEG and nothing else: the partner's page always makes one. */
export const isJpeg = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;

// Next bundles each route on its own; they must share one set of rooms.
const shared = globalThis as typeof globalThis & { __agjentiLiveRooms?: ReturnType<typeof createRooms> };
const create = () => {
  const created = createRooms();
  // Rooms left behind go away also when nobody asks for anything.
  setInterval(created.tick, 60_000).unref?.();
  return created;
};
export const rooms = (shared.__agjentiLiveRooms ??= create());
