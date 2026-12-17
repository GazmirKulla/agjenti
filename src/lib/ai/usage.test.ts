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
