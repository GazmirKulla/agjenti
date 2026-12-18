/**
 * Text delta streaming, T0: the planner's one model request, received as a stream (ASSISTANT_PLANNER_STREAM, default off).
 * Internal only: nothing here reaches the owner. The same request is sent with `stream: true`; the response the planner
 * goes on with is the provider's own final response object (its terminal event), with `output_text` built exactly as the
 * SDK builds it for a non-streamed call, so parsing, validation, repairs, retries, usage and telemetry are unchanged.
 * The deltas are only watched, to measure when the first character of the answer's `message` arrived.
 *
 * No model call is added and the request is unchanged apart from `stream` (instructions, schema and input are the same
 * bytes, so prompt caching is unaffected). Usage is metered once, by the client's fetch (ai/usage.ts reads the terminal
 * event of a streamed body).
 */
import type OpenAI from "openai";
import { APIConnectionError, APIConnectionTimeoutError } from "openai";
import type { Response as ModelResponse, ResponseCreateParamsNonStreaming, ResponseStreamEvent } from "openai/resources/responses/responses";

/** The response the planner reads, as `client.responses.create` returns it for a non-streamed request. */
export type PlannerResponse = ModelResponse & { output_text: string };

/** What the stream showed, for the planning log: codes and numbers only. */
export type PlannerStreamRecord = {
  /** Milliseconds from sending to the first character of the top-level `message` value; absent when it never came. */
  firstAnswerMs?: number;
  /** Milliseconds from sending to the first delta of any kind. */
  firstDeltaMs?: number;
  deltas: number;
  /** The deltas joined equal the final response's text (always expected; false is a finding, never a failure). */
  matched: boolean;
};

/** The SDK's own `output_text` (openai/lib/ResponsesParser addOutputText): the text of every message's output_text parts. */
export function outputText(response: Pick<ModelResponse, "output">): string {
  const texts: string[] = [];
  for (const output of response.output ?? []) {
    if (output.type !== "message") continue;
    for (const content of output.content) if (content.type === "output_text") texts.push(content.text);
  }
  return texts.join("");
}

/**
 * Watches a JSON document arrive in pieces and tells when the first character of the top-level `message` string value
 * arrives. It reads JSON syntax only (strings, escapes, nesting), never the meaning of any text. An escape counts as a
 * character; an empty message never fires.
 */
export function answerStartWatch() {
  let depth = 0, inString = false, escaped = false, isKey = false, key = "", lastKey: string | null = null;
  let afterColon = false, inMessage = false, fired = false;
  return {
    /** Feeds one piece; true once (the piece in which the message's first character arrived). */
    push(piece: string): boolean {
      if (fired) return false;
      for (const c of piece) {
        if (inString) {
          if (inMessage && (escaped || c !== '"')) { fired = true; return true; }
          if (escaped) { escaped = false; if (isKey) key += c; continue; }
          if (c === "\\") { escaped = true; continue; }
          if (c === '"') { inString = false; if (isKey) lastKey = key; continue; }
          if (isKey) key += c;
          continue;
        }
        if (c === " " || c === "\n" || c === "\r" || c === "\t") continue;
        if (c === '"') {
          inString = true; key = "";
          isKey = depth === 1 && !afterColon;
          inMessage = depth === 1 && afterColon && lastKey === "message";
          afterColon = false;
          continue;
        }
        if (c === ":" && depth === 1) { afterColon = true; continue; }
        afterColon = false;
        if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") depth--;
      }
      return false;
    },
  };
}

const TERMINAL = new Set(["response.completed", "response.incomplete", "response.failed"]);

/**
 * Reads a planner stream up to its first terminal event and returns that event's response with `output_text`, as a
 * non-streamed call would, whatever its status (completed, incomplete or failed: the planner's own status check
 * decides, as today). Throws when the stream ends without a terminal event (a broken connection, as a non-streamed call
 * would throw) or the provider reports an error event (code `provider_stream_error`, a provider failure like an HTTP error).
 *
 * `drained`: the rest of the stream is read to its end in the background, never left early: leaving an SDK stream
 * early aborts its request, which would also cut the copy of the body the usage meter reads (ai/usage.ts). Events
 * after the terminal one, a repeated terminal event included, are ignored; a stream that breaks after it changes nothing.
 */
export async function readPlannerStream(events: AsyncIterable<ResponseStreamEvent>, begun: number,
  now: () => number = () => performance.now()): Promise<{ response: PlannerResponse; record: PlannerStreamRecord; drained: Promise<void> }> {
  const watch = answerStartWatch();
  const record: PlannerStreamRecord = { deltas: 0, matched: false };
  const iterator = events[Symbol.asyncIterator]();
  let text = "", final: ModelResponse | null = null;
  for (;;) {
    const next = await iterator.next();
    if (next.done) break;
    const event = next.value;
    if (event.type === "response.output_text.delta") {
      record.deltas++;
      record.firstDeltaMs ??= Math.round(now() - begun);
      text += event.delta;
      if (watch.push(event.delta)) record.firstAnswerMs = Math.round(now() - begun);
    } else if (TERMINAL.has(event.type)) {
      final = (event as { response: ModelResponse }).response;
      break;
    } else if (event.type === "error") throw new Error("provider_stream_error");
  }
  if (!final) throw new APIConnectionError({ message: "The response stream ended before the response did." });
  const drained = (async () => { try { while (!(await iterator.next()).done) { /* ignored */ } } catch { /* after the terminal event */ } })();
  const response = { ...final, output_text: outputText(final) } as PlannerResponse;
  record.matched = text === response.output_text;
  return { response, record, drained };
}

/**
 * The planner's request as a stream, with the same limit on the whole call as the non-streamed request has (the client's
 * timeout; for a stream the SDK's own timeout covers only the wait for the first byte). Past it the call ends with the
 * SDK's own timeout error, so the failure is classified exactly as today's. The response is returned at its terminal
 * event; the same limit ends a connection the provider holds open after it.
 */
export async function streamedPlannerCall(client: OpenAI, request: ResponseCreateParamsNonStreaming, begun: number,
  onRecord: (record: PlannerStreamRecord) => void): Promise<PlannerResponse> {
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; deadline.abort(); }, client.timeout);
  let drained: Promise<void> | null = null;
  try {
    const stream = await client.responses.create({ ...request, stream: true }, { signal: deadline.signal });
    const read = await readPlannerStream(stream, begun);
    drained = read.drained;
    onRecord(read.record);
    return read.response;
  } catch (error) {
    if (timedOut) throw new APIConnectionTimeoutError();
    throw error;
  } finally {
    if (drained) void drained.finally(() => clearTimeout(timer));
    else clearTimeout(timer);
  }
}
