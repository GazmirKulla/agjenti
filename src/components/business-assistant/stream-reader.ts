/**
 * Streaming M2 (docs/research/progressive-streaming-phase1-checkpoint.md §5): the panel's reader of one Assistant answer.
 * A JSON response is today's path, unchanged. A text/event-stream response (only when ASSISTANT_STREAM lets the route
 * send one) yields the turn's real execution statuses, then exactly one terminal event whose body is the very JSON the
 * route would have returned. Nothing before the terminal event is shown as an answer, and nothing here ever sends a
 * request: an interrupted stream is recovered from the conversation history, never by resending.
 */
import { createStreamDecoder, STREAM_MEDIA_TYPE, type ErrorBody, type StatusStage } from "@/lib/business-assistant/stream-protocol";

export type Answer =
  /** Not a stream (switch off, not eligible, any refusal before the turn): today's handling. */
  | { kind: "json"; ok: boolean; status: number; data: unknown }
  /** The terminal `done`: the body a 200 JSON response carries today. */
  | { kind: "done"; data: unknown }
  /** The terminal `error`: today's status and error body. */
  | { kind: "error"; status: number; data: ErrorBody }
  /** No terminal event. `begun`: the server had recorded the turn, so its outcome is in the history. */
  | { kind: "interrupted"; begun: boolean }
  /** A newer protocol than this client reads: never interpreted, recovered from the history. */
  | { kind: "incompatible" };

/** What the waiting indicator may show: the latest step reached, as a code (labels are the panel's own UI text). */
export type Progress = "ready" | StatusStage;

/** A feature check, not a user agent check: the browser can read a response body as it arrives. */
export function canStream() {
  return typeof ReadableStream === "function" && typeof TextDecoder === "function" && typeof Response === "function"
    && "body" in Response.prototype && typeof ReadableStream.prototype.getReader === "function";
}

/** The Accept header of a request that can take a stream; JSON stays acceptable, so the route may always answer JSON. */
export const STREAM_ACCEPT = `${STREAM_MEDIA_TYPE}, application/json`;

/**
 * The one POST of a request and its answer. `body`: FormData as is, or a JSON text. `stream`: ask for a stream (a plan
 * request in a browser that can read one); the route still answers JSON whenever it does not stream. A fetch that
 * fails before any response rejects as today. This sends exactly one request, whatever happens after.
 */
export async function postAnswer(url: string, body: FormData | string, options: { signal: AbortSignal; stream: boolean },
  onProgress: (progress: Progress) => void, send: typeof fetch = fetch, onData?: OnData): Promise<Answer> {
  const response = await send(url, { method: "POST", signal: options.signal, ...(typeof body === "string"
    ? { headers: { "Content-Type": "application/json", ...(options.stream ? { Accept: STREAM_ACCEPT } : {}) }, body } : { body }) });
  return readAnswer(response, onProgress, onData);
}

/** A verified reading the server sent before the end (amendment 2): its unit and its surface, still unchecked here. The
 * panel validates the surface before it shows it, and shows it only as data read so far, never as the answer. */
export type OnData = (unit: string, surface: unknown) => void;

/** Reads one answer. `onProgress` receives step codes only, never server text. A broken connection is `interrupted`. */
export async function readAnswer(response: Response, onProgress: (progress: Progress) => void, onData?: OnData): Promise<Answer> {
  const type = response.headers.get("Content-Type") ?? "";
  const reader = type.toLowerCase().startsWith(STREAM_MEDIA_TYPE) ? response.body?.getReader() : undefined;
  if (!reader) return { kind: "json", ok: response.ok, status: response.status, data: await response.json() };
  const decoder = createStreamDecoder();
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      // An abort (unmount, timeout) or a dropped connection rejects the read: how the stream ended decides.
      try { chunk = await reader.read(); } catch { break; }
      if (chunk.done) break;
      for (const event of decoder.push(chunk.value)) {
        if (event.type === "ready") onProgress("ready");
        else if (event.type === "status") onProgress(event.stage);
        // Never an end: a reader that let a data event fall through to `error` would end a good answer as a failure.
        else if (event.type === "data") onData?.(event.unit, event.surface);
        else if (event.type === "done") return { kind: "done", data: event.result };
        else return { kind: "error", status: event.status, data: event.body };
      }
    }
  } finally {
    // Only this reader is released: the connection ends with the server's terminal event or the abort, never a Stop.
    reader.releaseLock();
  }
  const end = decoder.end();
  if (end.kind === "complete") return end.terminal.type === "done" ? { kind: "done", data: end.terminal.result }
    : { kind: "error", status: end.terminal.status, data: end.terminal.body };
  return end.kind === "incompatible" ? { kind: "incompatible" } : { kind: "interrupted", begun: end.begun };
}

/** Owner-facing texts of an answer that did not arrive. UI text only, shown once, never read back. */
export const INTERRUPTED_RECORDED = "Lidhja u ndërpre, por kërkesa u regjistrua. Përgjigjja do të shfaqet te historiku.";
export const INTERRUPTED_UNRECORDED = "Lidhja u ndërpre para se kërkesa të regjistrohej. Mund ta dërgosh përsëri; nuk kryhet asgjë dy herë.";
export const INCOMPATIBLE = "Kjo pamje duhet rifreskuar për të lexuar përgjigjen. Përgjigjja do të shfaqet te historiku.";

/**
 * An answer as today's request() result: `ok` and the body for `json`, `done` and `error`; otherwise an Error the panel
 * handles as any failed request (its text, the history re-read, sendAttempt kept so a manual resend is recovered).
 */
export function settle(answer: Answer): { ok: boolean; data: unknown } {
  switch (answer.kind) {
    case "json": return { ok: answer.ok, data: answer.data };
    case "done": return { ok: true, data: answer.data };
    case "error": return { ok: false, data: answer.data };
    case "interrupted": throw Object.assign(new Error(answer.begun ? INTERRUPTED_RECORDED : INTERRUPTED_UNRECORDED), { recovery: "history" as const });
    case "incompatible": throw Object.assign(new Error(INCOMPATIBLE), { recovery: "history" as const });
  }
}

/** The waiting indicator's label for a step (§5 of the plan); one label per step, no timers. */
export function progressLabel(progress: Progress | null): string | null {
  switch (progress) {
    case null: return null;
    case "ready": return "Po punoj…";
    case "begun": return "Kërkesa u regjistrua";
    case "context": case "relation": case "prior_plan": case "chart": case "briefing": return "Po lexoj biznesin dhe bisedën";
    case "model": return "Po përgatis përgjigjen";
    case "search": return "Po lexoj të dhënat";
    case "proposal": return "Po përgatis ndryshimin";
  }
}
