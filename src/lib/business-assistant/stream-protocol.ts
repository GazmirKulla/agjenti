/**
 * The Assistant's progressive response, protocol version 1 (Phase 5A, docs/research/progressive-streaming-m0-contract.md).
 * Shared by the route (server) and the panel (browser): it imports nothing, so neither side can pull the other's code in.
 *
 * One response carries real execution statuses as codes, then exactly one terminal event: `done` with the very JSON body
 * the route returns today, or `error` with today's status code and error body. Nothing before the terminal event carries
 * text, prompts, reasoning, reader arguments, tokens, forms, previews or any other action control. The one exception
 * (amendment 2, progressive-streaming-m0-contract.md §14): a `data` event carries one reading's datasets as a server-built,
 * validated, display-only surface, never model text, citation numbers or a control.
 *
 * Wire format (Server-Sent Events): `event: <type>`, `id: <seq>`, `data: {"v":1,...}`, a blank line. `: hb` comments keep
 * idle proxies open. A reader ignores comments, unknown event types and unknown fields (forward compatible), refuses a
 * newer protocol version, drops malformed or repeated events, and accepts only the first terminal event.
 */

export const STREAM_PROTOCOL = 1;
export const STREAM_MEDIA_TYPE = "text/event-stream";
/** no-transform keeps Next's compression from buffering; X-Accel-Buffering asks a proxy not to buffer. */
export const STREAM_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": `${STREAM_MEDIA_TYPE}; charset=utf-8`,
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
  "X-Agjenti-Stream": String(STREAM_PROTOCOL),
};
export const HEARTBEAT_MS = 15_000;
export const HEARTBEAT = ": hb\n\n";
/** Larger than any reply the route returns; beyond it the stream counts as broken, never as a partial answer. */
export const MAX_EVENT_BYTES = 8 * 1024 * 1024;
/** One `data` event, encoded, at most the size of a stored reply's blocks (blocks.ts MAX_BLOCKS_BYTES). */
export const MAX_DATA_EVENT_BYTES = 65_536;
/** A unit: the sorted dataset ids of one reading (protocol keys), joined by ",", at most 8 (presentation LIMITS.datasets). */
const UNIT = /^[a-z][a-z0-9_]{0,47}(,[a-z][a-z0-9_]{0,47}){0,7}$/;
export const isDataUnit = (value: unknown): value is string => typeof value === "string" && UNIT.test(value);

/**
 * Real steps of a turn, each emitted when the server enters it. `begun`: the turn is durably recorded (its requestId is
 * stored), so from here the outcome is in the conversation history whatever happens to the connection.
 */
export const STATUS_STAGES = ["begun", "context", "chart", "relation", "prior_plan", "briefing", "model", "search", "proposal"] as const;
export type StatusStage = typeof STATUS_STAGES[number];
const CODE = /^[a-z][a-z0-9_]{1,39}$/;

export type ErrorBody = { error: string; outcome?: { status: string }; publication?: unknown };
export type StreamEvent =
  | { type: "ready"; protocol: number }
  | { type: "status"; stage: StatusStage; reader?: string }
  | { type: "done"; result: unknown }
  | { type: "error"; status: number; body: ErrorBody }
  /** Not terminal: one reading's verified datasets. `surface` is checked by the server before it is sent and again by
   * the panel before it is shown (this module imports nothing, so it only checks that it is an object). */
  | { type: "data"; unit: string; surface: unknown };
export type TerminalEvent = Extract<StreamEvent, { type: "done" | "error" }>;
export const isTerminal = (event: StreamEvent): event is TerminalEvent => event.type === "done" || event.type === "error";

/** A status event only from codes: a known stage and, for a search, the reader's kind. Anything else is null (dropped). */
export function statusEvent(stage: unknown, reader?: unknown): Extract<StreamEvent, { type: "status" }> | null {
  if (typeof stage !== "string" || !(STATUS_STAGES as readonly string[]).includes(stage)) return null;
  if (reader !== undefined && (typeof reader !== "string" || !CODE.test(reader))) return null;
  return { type: "status", stage: stage as StatusStage, ...(reader !== undefined ? { reader } : {}) };
}

function payload(event: StreamEvent): Record<string, unknown> {
  switch (event.type) {
    case "ready": return { protocol: event.protocol };
    case "status": return { stage: event.stage, ...(event.reader !== undefined ? { reader: event.reader } : {}) };
    case "done": return { result: event.result };
    case "error": return { status: event.status, body: event.body };
    case "data": return { unit: event.unit, surface: event.surface };
  }
}

/** One event on the wire. JSON never contains a raw newline, so `data` is always a single line. */
export function encodeEvent(event: StreamEvent, seq: number): string {
  return `event: ${event.type}\nid: ${seq}\ndata: ${JSON.stringify({ v: STREAM_PROTOCOL, ...payload(event) })}\n\n`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Server side: the writer the route gives the turn. It never throws and it ends with exactly one terminal event.

export type StreamWriter = {
  status(stage: StatusStage, reader?: string): void;
  done(result: unknown): void;
  error(status: number, body: ErrorBody): void;
  /** True only when the event was handed to the response stream (enqueued): never a claim that the browser received it.
   * False after the terminal event, when the connection refused the write, or when the event is invalid or too large. */
  data(unit: string, surface: unknown): boolean;
  heartbeat(): void;
  /** True once a terminal event was written or the connection refused a write: everything later is dropped. */
  readonly closed: boolean;
  /** Counts for tracking (codes and numbers only). */
  readonly counts: { written: number; dropped: number };
};

/**
 * `enqueue` is the stream controller's write. A write that throws (the client disconnected, the stream was cancelled)
 * closes the writer quietly: the turn goes on and finishes as it would without a stream. Statuses may arrive from code
 * that must never fail because of the transport, so no method here throws, whatever it is given.
 */
export function createStreamWriter(enqueue: (text: string) => void): StreamWriter {
  let seq = 0, closed = false, terminal = false;
  const counts = { written: 0, dropped: 0 };
  const write = (text: string) => {
    if (closed) { counts.dropped++; return false; }
    try { enqueue(text); counts.written++; return true; }
    catch { closed = true; counts.dropped++; return false; }
  };
  const send = (event: StreamEvent | null, maxBytes = Infinity): boolean => {
    if (!event || terminal) { counts.dropped++; return false; }
    if (isTerminal(event)) terminal = true;
    let text: string;
    try { text = encodeEvent(event, seq + 1); } catch { counts.dropped++; if (terminal) closed = true; return false; }
    if (maxBytes !== Infinity && new TextEncoder().encode(text).length > maxBytes) { counts.dropped++; return false; }
    seq++;
    const written = write(text);
    if (terminal) closed = true;
    return written;
  };
  write(encodeEvent({ type: "ready", protocol: STREAM_PROTOCOL }, ++seq));
  return {
    status: (stage, reader) => send(statusEvent(stage, reader)),
    done: result => send({ type: "done", result }),
    error: (status, body) => send(Number.isInteger(status) && status >= 400 && status < 600 && body && typeof body.error === "string"
      ? { type: "error", status, body } : { type: "error", status: 500, body: { error: "Veprimi nuk përfundoi. Provo përsëri pas pak." } }),
    data: (unit, surface) => send(isDataUnit(unit) && !!surface && typeof surface === "object" && !Array.isArray(surface)
      ? { type: "data", unit, surface } : null, MAX_DATA_EVENT_BYTES),
    heartbeat: () => { if (!terminal) write(HEARTBEAT); },
    get closed() { return closed; },
    counts,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Client side: an incremental reader of the response body.

/** How a stream ended for the client. Only `complete` carries the answer; nothing else may be shown as one. */
export type StreamEnd =
  | { kind: "complete"; terminal: TerminalEvent }
  /** No terminal event. `begun`: the server had recorded the turn, so its outcome is in the history (re-read it). */
  | { kind: "interrupted"; begun: boolean }
  /** The server speaks a newer protocol: stop reading and recover from the history. */
  | { kind: "incompatible"; protocol: number };

export type StreamDecoder = {
  /** Feeds bytes (or text) as they arrive; returns the events completed by them, in order, without duplicates. */
  push(chunk: Uint8Array | string): StreamEvent[];
  /** The body ended or the connection broke: how the stream ended. */
  end(): StreamEnd;
  readonly counts: { malformed: number; duplicate: number; ignored: number; afterTerminal: number };
};

export function createStreamDecoder(): StreamDecoder {
  const text = new TextDecoder("utf-8");
  let buffer = "", held = 0, broken = false, begun = false, lastSeq = 0;
  let terminal: TerminalEvent | null = null, newer: number | null = null;
  let field = { event: "", data: [] as string[], id: "" };
  const counts = { malformed: 0, duplicate: 0, ignored: 0, afterTerminal: 0 };

  const dispatch = (out: StreamEvent[]) => {
    const { event: type, data, id } = field;
    field = { event: "", data: [], id: "" };
    held = 0;
    if (!data.length && !type) return;
    if (terminal) { counts.afterTerminal++; return; }
    if (newer !== null) return;
    const seq = /^\d{1,15}$/.test(id) ? Number(id) : null;
    if (seq !== null && seq <= lastSeq) { counts.duplicate++; return; }
    let value: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(data.join("\n"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not_an_object");
      value = parsed as Record<string, unknown>;
    } catch { counts.malformed++; return; }
    if (typeof value.v !== "number" || !Number.isInteger(value.v)) { counts.malformed++; return; }
    if (value.v > STREAM_PROTOCOL) { newer = value.v; return; }
    const event = read(type || "message", value);
    if (event === "unknown") { counts.ignored++; if (seq !== null) lastSeq = seq; return; }
    if (!event) { counts.malformed++; return; }
    if (seq !== null) lastSeq = seq;
    if (event.type === "status" && event.stage === "begun") begun = true;
    if (isTerminal(event)) terminal = event;
    out.push(event);
  };

  const line = (raw: string, out: StreamEvent[]) => {
    if (raw === "") return dispatch(out);
    if (raw.startsWith(":")) return;
    const colon = raw.indexOf(":");
    const name = colon < 0 ? raw : raw.slice(0, colon);
    let value = colon < 0 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (name === "event") field.event = value;
    else if (name === "data") { field.data.push(value); held += value.length; }
    else if (name === "id") field.id = value;
  };

  return {
    push(chunk) {
      const out: StreamEvent[] = [];
      if (broken) return out;
      buffer += typeof chunk === "string" ? chunk : text.decode(chunk, { stream: true });
      for (;;) {
        const match = /\r\n|\r|\n/.exec(buffer);
        // A lone CR at the end may be the first half of CRLF: wait for the next chunk.
        if (!match || (match[0] === "\r" && match.index === buffer.length - 1)) break;
        line(buffer.slice(0, match.index), out);
        buffer = buffer.slice(match.index + match[0].length);
      }
      // One event larger than any reply: the stream is broken, never a partial answer.
      if (buffer.length + held > MAX_EVENT_BYTES) { broken = true; buffer = ""; held = 0; field = { event: "", data: [], id: "" }; }
      return out;
    },
    end() {
      // A CR held back as a possible CRLF half was a line ending after all.
      if (!broken && buffer.endsWith("\r")) { const out: StreamEvent[] = []; line(buffer.slice(0, -1), out); buffer = ""; }
      if (newer !== null) return { kind: "incompatible", protocol: newer };
      if (terminal) return { kind: "complete", terminal };
      return { kind: "interrupted", begun };
    },
    counts,
  };
}

/** An event from its type and payload; null when a known type is malformed, "unknown" for a type this version lacks. */
function read(type: string, value: Record<string, unknown>): StreamEvent | null | "unknown" {
  switch (type) {
    case "ready":
      return typeof value.protocol === "number" ? { type: "ready", protocol: value.protocol } : null;
    case "status":
      return statusEvent(value.stage, value.reader);
    case "done":
      return "result" in value ? { type: "done", result: value.result } : null;
    case "data":
      return isDataUnit(value.unit) && !!value.surface && typeof value.surface === "object" && !Array.isArray(value.surface)
        ? { type: "data", unit: value.unit, surface: value.surface } : null;
    case "error": {
      const body = value.body as ErrorBody | undefined;
      return typeof value.status === "number" && Number.isInteger(value.status) && value.status >= 400 && value.status < 600
        && body && typeof body === "object" && typeof body.error === "string" ? { type: "error", status: value.status, body } : null;
    }
    default:
      return "unknown";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stop (Phase 5A-2). A request of its own: `{ mode: "stop", requestId }` to the same route, answered as JSON.

/**
 * What the server could do at the moment it received Stop, never what the turn's outcome is (that comes only from the
 * terminal event or the history):
 * - stopping: the turn had changed nothing yet and was asked to stop; it may still finish if it was past its last check.
 * - detached: the turn may already be changing data, so it continues; the reply appears in the history.
 * - unknown:  no running turn of this user and business with that id on this server (finished, not begun, another
 *             instance, or not theirs: the same answer for all, so it reveals nothing).
 */
export const STOP_OUTCOMES = ["stopping", "detached", "unknown"] as const;
export type StopOutcome = typeof STOP_OUTCOMES[number];
export type StopRequest = { mode: "stop"; requestId: string };
export type StopResponse = { stop: StopOutcome };
export function readStopResponse(value: unknown): StopOutcome {
  const stop = value && typeof value === "object" ? (value as { stop?: unknown }).stop : undefined;
  return typeof stop === "string" && (STOP_OUTCOMES as readonly string[]).includes(stop) ? stop as StopOutcome : "unknown";
}
