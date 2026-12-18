import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: mocks.rpc }) }));
import { attributeAiUsage, meteredFetch, meteredRoute, usageFrom, withAiUsage } from "./usage";
import { aiUsageSummary } from "./usage-report";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ error: null });
});

it("summarises billed tokens as prompt plus completion", () => {
  expect(aiUsageSummary({ calls: 7, inputTokens: 100, outputTokens: 20 })).toEqual({
    calls: 7,
    tokens: 120,
  });
});

it("reads usage from Responses, Chat Completions and Embeddings bodies", () => {
  expect(usageFrom({ model: "gpt-5", usage: { input_tokens: 12, output_tokens: 4 } })).toEqual({ model: "gpt-5", input: 12, output: 4, cached: 0 });
  expect(usageFrom({ model: "gpt-4o", usage: { prompt_tokens: 9, completion_tokens: 3 } })).toEqual({ model: "gpt-4o", input: 9, output: 3, cached: 0 });
  expect(usageFrom({ model: "text-embedding-3-small", usage: { prompt_tokens: 5, total_tokens: 5 } })).toEqual({ model: "text-embedding-3-small", input: 5, output: 0, cached: 0 });
  expect(usageFrom(null)).toEqual({ model: "unknown", input: 0, output: 0, cached: 0 });
});

it("reads the cached part of the input from Responses and Chat Completions, never more than the input", () => {
  expect(usageFrom({ model: "gpt-5", usage: { input_tokens: 2000, output_tokens: 40, input_tokens_details: { cached_tokens: 1536 } } }).cached).toBe(1536);
  expect(usageFrom({ model: "gpt-4o", usage: { prompt_tokens: 1200, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 1024 } } }).cached).toBe(1024);
  expect(usageFrom({ model: "gpt-5", usage: { input_tokens: 100, output_tokens: 1, input_tokens_details: { cached_tokens: 500 } } }).cached).toBe(100);
  expect(usageFrom({ model: "gpt-5", usage: { input_tokens: 100, output_tokens: 1, input_tokens_details: { cached_tokens: "many" } } }).cached).toBe(0);
});

it("records one call for the business of the enclosing scope and returns the body intact", async () => {
  const body = { model: "gpt-5", usage: { input_tokens: 10, output_tokens: 2 } };
  const fetch = meteredFetch(async () => json(body));
  const response = await withAiUsage("b1", () => fetch("https://api.openai.com/v1/responses"));
  expect(await response.json()).toEqual(body);
  await settle();
  expect(mocks.rpc).toHaveBeenCalledWith("record_ai_usage_attributed", { p_business: "b1", p_model: "gpt-5", p_input: 10, p_output: 2, p_cached: 0,
    p_agent: "unknown", p_role: "none", p_workload: "unknown", p_execution: "live" });
});

it("attributes a route scope to the business named after authorization, across awaits", async () => {
  const fetch = meteredFetch(async () => json({ model: "gpt-5" }));
  const handler = meteredRoute(async () => {
    await settle();
    attributeAiUsage("b2");
    await settle();
    return fetch("https://api.openai.com/v1/responses");
  });
  await handler();
  await settle();
  expect(mocks.rpc).toHaveBeenCalledWith("record_ai_usage_attributed", expect.objectContaining({ p_business: "b2" }));
});

it("keeps concurrent businesses apart", async () => {
  const fetch = meteredFetch(async () => json({ model: "gpt-5" }));
  await Promise.all([
    withAiUsage("a", async () => { await settle(); return fetch("https://api.openai.com/v1/responses"); }),
    withAiUsage("b", () => fetch("https://api.openai.com/v1/responses")),
  ]);
  await settle();
  expect(mocks.rpc.mock.calls.map(([, args]) => args.p_business).sort()).toEqual(["a", "b"]);
});

it("does not record failed or unattributed requests", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await withAiUsage("b1", () => meteredFetch(async () => json({ error: "x" }, 429))("https://api.openai.com/v1/responses"));
  await meteredFetch(async () => json({ model: "gpt-5" }))("https://api.openai.com/v1/responses");
  await settle();
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith("[ai.usage] request without business", "/v1/responses");
  warn.mockRestore();
});

it("never fails the caller when recording fails", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.rpc.mockRejectedValue(new Error("db down"));
  const response = await withAiUsage("b1", () => meteredFetch(async () => json({ model: "gpt-5" }))("https://api.openai.com/v1/responses"));
  expect(response.ok).toBe(true);
  await settle();
  expect(error).toHaveBeenCalled();
  error.mockRestore();
});

it("asks the guard before each request, also through a nested attribution, and reports how each ended", async () => {
  const { guardAiRequests } = await import("./usage");
  const ends: unknown[] = [], bodies: string[] = [];
  const guard = async (request: { body: string }) => { bodies.push(request.body); return async (end: unknown) => { ends.push(end); }; };
  const ok = meteredFetch(async () => json({ model: "gpt-5.6-luna", usage: { input_tokens: 30, output_tokens: 5 } }));
  const value = await guardAiRequests("b", guard, async () => {
    await withAiUsage("b", () => ok("https://api.openai.com/v1/responses", { method: "POST", body: "{\"a\":1}" }));
    await meteredFetch(async () => json({ error: "x" }, 400))("https://api.openai.com/v1/responses", { method: "POST", body: "{}" });
    await meteredFetch(async () => { throw new Error("network"); })("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }).catch(() => null);
    return "done";
  });
  expect(value).toBe("done");
  expect(bodies).toEqual(["{\"a\":1}", "{}", "{}"]);
  // A success is reported once its usage is read, so after the failures that came later.
  expect(ends).toEqual(expect.arrayContaining([{ model: "gpt-5.6-luna", input: 30, output: 5, cached: 0 }, "rejected", "no_response"]));
  expect(ends).toHaveLength(3);
});

it("never sends a request the guard refuses", async () => {
  const { guardAiRequests } = await import("./usage");
  const inner = vi.fn(async () => json({}));
  const refuse = async () => { throw new Error("budget_exhausted"); };
  await expect(guardAiRequests("b", refuse, () => meteredFetch(inner)("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }))).rejects.toThrow("budget_exhausted");
  expect(inner).not.toHaveBeenCalled();
});

/** T0 (business-assistant/planner-stream.ts): a streamed Responses body is metered once, from its terminal event. */
const sse = (events: unknown[], end = "") => new Response(events.map(e => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("") + end,
  { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
const terminal = (type: string) => ({ type, response: { model: "gpt-5", status: type.slice(9), usage: { input_tokens: 40, output_tokens: 7, input_tokens_details: { cached_tokens: 32 } } } });
const created = { type: "response.created", response: { model: "gpt-5", status: "in_progress", usage: null } };
const delta = { type: "response.output_text.delta", delta: "{\"a\":" };

it("meters a streamed response once, from its terminal event, while the caller reads the same stream", async () => {
  const { guardAiRequests } = await import("./usage");
  for (const type of ["response.completed", "response.incomplete", "response.failed"]) {
    mocks.rpc.mockClear();
    const ends: unknown[] = [];
    const guard = async () => async (end: unknown) => { ends.push(end); };
    await guardAiRequests("b", guard, async () => {
      const response = await meteredFetch(async () => sse([created, delta, delta, terminal(type)], "data: [DONE]\n\n"))("https://api.openai.com/v1/responses", { method: "POST", body: "{}" });
      expect(await response.text()).toContain(type); // the caller's stream is whole
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("record_ai_usage_attributed", expect.objectContaining({ p_business: "b", p_model: "gpt-5", p_input: 40, p_output: 7, p_cached: 32 }));
    expect(ends).toEqual([{ model: "gpt-5", input: 40, output: 7, cached: 32 }]);
  }
});

it("a stream that ends without a terminal event records nothing and is reported as possibly billed without an answer", async () => {
  const { guardAiRequests } = await import("./usage");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const ends: unknown[] = [];
  await guardAiRequests("b", async () => async (end: unknown) => { ends.push(end); }, async () => {
    await (await meteredFetch(async () => sse([created, delta]))("https://api.openai.com/v1/responses", { method: "POST", body: "{}" })).text();
  });
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(ends).toEqual(["no_response"]);
  error.mockRestore();
});

it("a streamed body: a malformed data line is skipped, the first terminal event with measured usage counts once, unknown usage never counts", async () => {
  const { guardAiRequests } = await import("./usage");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const run = async (body: Response) => {
    mocks.rpc.mockClear();
    const ends: unknown[] = [];
    await guardAiRequests("b", async () => async (end: unknown) => { ends.push(end); }, async () => {
      await (await meteredFetch(async () => body)("https://api.openai.com/v1/responses", { method: "POST", body: "{}" })).text();
    });
    return { ends, calls: mocks.rpc.mock.calls.length };
  };
  const later = { type: "response.completed", response: { model: "gpt-5", usage: { input_tokens: 999, output_tokens: 999 } } };
  expect(await run(sse([created, terminal("response.completed"), later], "data: {not json\n\n"))).toEqual({ ends: [{ model: "gpt-5", input: 40, output: 7, cached: 32 }], calls: 1 });
  expect(await run(new Response("data: {not json\n\n" + `data: ${JSON.stringify(terminal("response.completed"))}\n\n`, { headers: { "content-type": "text/event-stream" } })))
    .toEqual({ ends: [{ model: "gpt-5", input: 40, output: 7, cached: 32 }], calls: 1 });
  for (const usage of [undefined, null, "40", {}, { input_tokens: "40", output_tokens: 7 }, { input_tokens: 40 }])
    expect(await run(sse([created, { type: "response.completed", response: { model: "gpt-5", usage } }]))).toEqual({ ends: ["no_response"], calls: 0 });
  error.mockRestore();
});
