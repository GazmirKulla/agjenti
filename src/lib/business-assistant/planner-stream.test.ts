import { describe, expect, it } from "vitest";
import { APIConnectionError, APIConnectionTimeoutError } from "openai";
import type OpenAI from "openai";
import type { ResponseCreateParamsNonStreaming, ResponseStreamEvent } from "openai/resources/responses/responses";
import { answerStartWatch, outputText, readPlannerStream, streamedPlannerCall } from "./planner-stream";

/** T0: synthetic provider streams only; no model is called. */
const answer = JSON.stringify({ planRelation: null, automation: null, choices: [], action: "clarify", id: null,
  message: "Porositë këtë muaj janë 57.", changes: [], presentation: { root: "r", components: [{ id: "r", type: "stack", message: "x" }] } });
const final = (text: string, status = "completed", over: Record<string, unknown> = {}) => ({ id: "resp_1", status, model: "gpt-x",
  usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 64 }, output_tokens_details: { reasoning_tokens: 5 } },
  output: [{ type: "reasoning", summary: [] }, { type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }], ...over });
const pieces = (text: string, size: number) => Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));
async function* events(text: string, terminal: string | null = "response.completed", size = 7, response = final(text, terminal?.slice(9) ?? "completed")) {
  yield { type: "response.created", response: { ...response, status: "in_progress" } };
  for (const delta of pieces(text, size)) yield { type: "response.output_text.delta", delta, item_id: "m", output_index: 1, content_index: 0, sequence_number: 0 };
  if (terminal) yield { type: terminal, response };
}
const stream = (it: AsyncGenerator<unknown>) => it as AsyncIterable<ResponseStreamEvent>;
let clock = 0;
const tick = () => ++clock;

describe("the first answer character: JSON syntax only, across any split", () => {
  const fireAt = (text: string, size: number) => {
    const watch = answerStartWatch();
    const at = pieces(text, size).findIndex(p => watch.push(p));
    return at < 0 ? null : at * size;
  };
  it("fires in the piece holding the message's first character, wherever the pieces are cut", () => {
    const first = answer.indexOf('"message":"') + '"message":"'.length;
    for (const size of [1, 2, 3, 7, 50]) expect(fireAt(answer, size)).toBe(Math.floor(first / size) * size);
  });
  it("only the top-level message: not a nested key, not a value that reads like the key, not an empty message", () => {
    expect(fireAt(JSON.stringify({ action: "message", presentation: { message: "nested" }, message: "" }), 1)).toBeNull();
    expect(fireAt(JSON.stringify({ choices: ["message"], message: "a" }), 1)).toBe(JSON.stringify({ choices: ["message"], message: "a" }).lastIndexOf("a"));
  });
  it("counts an escape as the first character; whitespace between tokens is allowed", () => {
    expect(fireAt('{ "message" : "\\nA" }', 1)).toBe('{ "message" : "'.length);
    expect(fireAt('{"mess\\u0061ge":"x"}', 1)).toBeNull(); // the key as written is not "message": JSON syntax, no decoding
  });
});

describe("reading the stream rebuilds today's response", () => {
  it("completed: the terminal response, with output_text as the SDK builds it; usage and status untouched", async () => {
    const { response, record } = await readPlannerStream(stream(events(answer)), 0, tick);
    expect(response.output_text).toBe(answer);
    expect(response.output_text).toBe(outputText(final(answer) as never));
    expect(JSON.parse(response.output_text)).toEqual(JSON.parse(answer));
    expect(response.usage).toEqual(final(answer).usage);
    expect(response.status).toBe("completed");
    expect(record).toMatchObject({ matched: true, deltas: Math.ceil(answer.length / 7) });
    expect(record.firstDeltaMs).toBeLessThanOrEqual(record.firstAnswerMs!);
  });
  it("incomplete and failed are returned as they ended, for the planner's own status check", async () => {
    expect((await readPlannerStream(stream(events(answer.slice(0, 40), "response.incomplete")), 0, tick)).response.status).toBe("incomplete");
    expect((await readPlannerStream(stream(events("", "response.failed")), 0, tick)).response).toMatchObject({ status: "failed", output_text: "" });
  });
  it("a refusal has no output_text, exactly as a non-streamed call", async () => {
    const refused = final("", "completed", { output: [{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: "no" }] }] });
    const { response } = await readPlannerStream(stream(events("", "response.completed", 7, refused)), 0, tick);
    expect(response.output_text).toBe("");
  });
  it("an error event is a provider failure; a stream that ends without a terminal event is a broken connection", async () => {
    async function* failing() { yield* events(answer.slice(0, 20), null); yield { type: "error", code: "server_error", message: "x" }; }
    await expect(readPlannerStream(stream(failing()), 0, tick)).rejects.toThrow("provider_stream_error");
    await expect(readPlannerStream(stream(events(answer, null)), 0, tick)).rejects.toBeInstanceOf(APIConnectionError);
  });
  it("records a mismatch between deltas and the final text as a finding; the final text is what is used", async () => {
    const { response, record } = await readPlannerStream(stream(events(answer, "response.completed", 7, final(answer + " "))), 0, tick);
    expect(response.output_text).toBe(answer + " ");
    expect(record.matched).toBe(false);
  });
});

describe("the streamed call", () => {
  const request = { model: "m", instructions: "i", input: "x", max_output_tokens: 9000, store: false, text: { format: { type: "json_schema", name: "n", strict: true, schema: {} } } } as ResponseCreateParamsNonStreaming;
  const client = (create: (body: unknown, options: { signal: AbortSignal }) => unknown, timeout = 45_000) =>
    ({ timeout, responses: { create } }) as unknown as OpenAI;

  it("sends the same request with stream on and nothing else changed, and returns the rebuilt response", async () => {
    const sent: unknown[] = [];
    const records: unknown[] = [];
    const response = await streamedPlannerCall(client(async body => { sent.push(body); return events(answer); }), request, 0, r => records.push(r));
    expect(sent).toEqual([{ ...request, stream: true }]);
    expect(response.output_text).toBe(answer);
    expect(records).toHaveLength(1);
  });
  it("the whole call is bounded by the client's timeout and fails with the SDK's timeout error, as a non-streamed call", async () => {
    let aborted = false;
    const slow = client(async (_body, { signal }) => (async function* () {
      yield* events(answer.slice(0, 10), null);
      await new Promise((_, reject) => signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }));
    })(), 30);
    await expect(streamedPlannerCall(slow, request, 0, () => {})).rejects.toBeInstanceOf(APIConnectionTimeoutError);
    expect(aborted).toBe(true);
  });
  it("a provider error before the stream opens is thrown unchanged", async () => {
    const error = Object.assign(new Error("rate"), { status: 429 });
    await expect(streamedPlannerCall(client(async () => { throw error; }), request, 0, () => {})).rejects.toBe(error);
  });
});
