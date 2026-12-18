import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * T0 metering, end to end: the app's real OpenAI client (MeteredOpenAI: the SDK with ai/usage.ts meteredFetch), the
 * planner's streamed call, and a synthetic provider body. Only the database and the network are stand-ins. Every turn
 * runs inside guardAiRequests, as the Assistant's budget reservation does, so a reservation left pending would hang it.
 */
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));

import OpenAI from "@/lib/ai/openai";
import { guardAiRequests, withAiUsage } from "@/lib/ai/usage";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { APIConnectionTimeoutError } from "openai";
import { streamedPlannerCall } from "./planner-stream";

const text = JSON.stringify({ action: "clarify", message: "Porositë janë 57." });
const usage = { input_tokens: 40, output_tokens: 7, input_tokens_details: { cached_tokens: 32 } };
const response = (status: string, over: Record<string, unknown> = {}) => ({ id: "r", model: "gpt-x", status, usage,
  output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }], ...over });
const frame = (event: Record<string, unknown>) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
const deltas = () => [frame({ type: "response.created", response: response("in_progress", { usage: null }) }),
  ...[0, 8, 16, 24].map(i => frame({ type: "response.output_text.delta", delta: text.slice(i, i + 8) })),
  frame({ type: "response.output_text.delta", delta: text.slice(32) })];
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Body = { frames: string[]; afterMs?: number; end?: "close" | "error" | "hang" };
/** A provider body sent frame by frame; after the last frame it closes `afterMs` later, errors, or never ends. */
function provider(body: Body) {
  return async (_input: unknown, init?: RequestInit) => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const abort = () => { try { controller.error(new DOMException("aborted", "AbortError")); } catch { /* already closed */ } };
        init?.signal?.addEventListener("abort", abort);
        for (const f of body.frames) { await sleep(1); if (init?.signal?.aborted) return; controller.enqueue(encoder.encode(f)); }
        await sleep(body.afterMs ?? 0);
        if (init?.signal?.aborted) return;
        if (body.end === "error") controller.error(new TypeError("terminated"));
        else if (body.end !== "hang") controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
  };
}

const request = { model: "planner", instructions: "i", input: "x", store: false, max_output_tokens: 100,
  text: { format: { type: "json_schema", name: "n", strict: true, schema: {} } } } as ResponseCreateParamsNonStreaming;

/** One planner call under a budget reservation: what the call gave, what metering recorded, how the reservation ended. */
async function call(body: Body, timeout = 2_000) {
  const ends: unknown[] = [];
  const guard = async () => async (end: unknown) => { ends.push(end); };
  const client = new OpenAI({ apiKey: "synthetic", maxRetries: 0, timeout, fetch: provider(body) as typeof fetch });
  let result: unknown, error: unknown;
  const settled = guardAiRequests("b1", guard, () => withAiUsage("b1", () => streamedPlannerCall(client, request, 0, () => {})))
    .then(r => { result = r; }, e => { error = e; });
  // The reservation must end: guardAiRequests waits for every metering promise, so a pending one fails this bound.
  const bounded = await Promise.race([settled.then(() => "settled"), sleep(timeout + 1_500).then(() => "pending")]);
  return { bounded, result: result as { status?: string; output_text?: string } | undefined, error, ends, recorded: m.rpc.mock.calls.length };
}
const measured = { model: "gpt-x", input: 40, output: 7, cached: 32 };

beforeEach(() => { vi.clearAllMocks(); m.rpc.mockResolvedValue({ error: null }); });

describe("exactly once, for every way a response ends", () => {
  for (const status of ["completed", "incomplete", "failed"]) it(`${status}: the planner gets the response; usage is recorded once, from the terminal event`, async () => {
    const out = await call({ frames: [...deltas(), frame({ type: `response.${status}`, response: response(status) })], afterMs: 20 });
    expect(out.bounded).toBe("settled");
    expect(out.result?.status).toBe(status);
    expect(out.recorded).toBe(1);
    expect(m.rpc).toHaveBeenCalledWith("record_ai_usage_attributed", expect.objectContaining({ p_business: "b1", p_input: 40, p_output: 7, p_cached: 32 }));
    expect(out.ends).toEqual([measured]);
  });

  it("a repeated terminal event is metered once, from the first", async () => {
    const out = await call({ frames: [...deltas(), frame({ type: "response.completed", response: response("completed") }),
      frame({ type: "response.completed", response: response("completed", { usage: { input_tokens: 999, output_tokens: 999 } }) })] });
    expect(out.result?.status).toBe("completed");
    expect(out.recorded).toBe(1);
    expect(out.ends).toEqual([measured]);
  });
});

describe("unknown usage is never measured zero", () => {
  const cases: [string, unknown][] = [["missing", undefined], ["null", null], ["not an object", "40"], ["no token counts", { input_tokens_details: {} }],
    ["non-numeric counts", { input_tokens: "40", output_tokens: 7 }]];
  for (const [name, value] of cases) it(`${name} usage: nothing recorded, the reservation ends as possibly billed`, async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await call({ frames: [...deltas(), frame({ type: "response.completed", response: response("completed", { usage: value }) })] });
    expect(out.bounded).toBe("settled");
    expect(out.recorded).toBe(0);
    expect(out.ends).toEqual(["no_response"]);
    error.mockRestore();
  });

});

describe("no reservation is left pending", () => {
  it("the stream breaks after the terminal event: the response stands and its usage is still metered", async () => {
    const out = await call({ frames: [...deltas(), frame({ type: "response.completed", response: response("completed") })], afterMs: 5, end: "error" });
    expect(out.bounded).toBe("settled");
    expect(out.result?.status).toBe("completed");
    expect(out.ends).toEqual([measured]);
  });

  it("the stream breaks before it: the call fails as a lost connection, nothing recorded, reservation ended", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await call({ frames: deltas(), afterMs: 5, end: "error" });
    expect(out.bounded).toBe("settled");
    expect(out.error).toBeTruthy();
    expect(out.recorded).toBe(0);
    expect(out.ends).toEqual(["no_response"]);
    error.mockRestore();
  });

  it("the provider stalls: the deadline aborts the call; nothing recorded, reservation ended", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await call({ frames: deltas(), end: "hang" }, 200);
    expect(out.bounded).toBe("settled");
    expect(out.error).toBeInstanceOf(APIConnectionTimeoutError);
    expect(out.recorded).toBe(0);
    expect(out.ends).toEqual(["no_response"]);
    error.mockRestore();
  });

  it("the provider holds the connection open after the terminal event: the call returns the response by its deadline and usage is metered", async () => {
    const out = await call({ frames: [...deltas(), frame({ type: "response.completed", response: response("completed") })], end: "hang" }, 200);
    expect(out.bounded).toBe("settled");
    expect(out.result?.status).toBe("completed");
    expect(out.ends).toEqual([measured]);
  });
});
