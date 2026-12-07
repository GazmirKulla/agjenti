import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const system = vi.fn(async () => undefined);
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc }) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: system }));

const { withModelBudget, requestCeiling } = await import("./budget");
const { meteredFetch } = await import("./usage");
const spec = { businessId: "b", scope: "attention.understand", defaultDailyMicroUsd: 250_000 };
const granted = (id = "r1") => ({ data: { ok: true, reservation: id }, error: null });
const calls = (name: string) => rpc.mock.calls.filter(([fn]) => fn === name).map(([, args]) => args);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** A request body of exactly `chars` characters for gpt-5.6-luna with this output limit. */
const body = (chars: number, limit = 500) => {
  const base = JSON.stringify({ model: "gpt-5.6-luna", max_output_tokens: limit, input: "" });
  return JSON.stringify({ model: "gpt-5.6-luna", max_output_tokens: limit, input: "x".repeat(chars - base.length) });
};
const send = (fetch: typeof globalThis.fetch, payload: string) => fetch("https://api.openai.com/v1/responses", { method: "POST", body: payload });
const answered = (usage: Record<string, unknown>) => meteredFetch(async () => json({ model: "gpt-5.6-luna", usage }));

beforeEach(() => {
  rpc.mockReset(); system.mockClear();
  rpc.mockImplementation(async (name: string) => name === "reserve_ai_budget" ? granted() : name === "record_ai_usage" ? { error: null } : { data: true, error: null });
});

describe("model budget", () => {
  it("reads a request's ceiling from what it sends: its size, its output limit and its model's price", () => {
    // 1000 chars × 0.2 + 500 tokens × 1.2 micro-USD
    expect(requestCeiling(body(1000))).toBe(800);
    expect(requestCeiling(JSON.stringify({ model: "gpt-5.6-luna", input: "x" }))).toBeNull();
    expect(requestCeiling(JSON.stringify({ model: "some-new-model", max_output_tokens: 10 }))).toBeNull();
    expect(requestCeiling("not json")).toBeNull();
  });

  it("reserves each request on what it sends, then settles each to its measured cost", async () => {
    const fetch = answered({ input_tokens: 300, output_tokens: 100, input_tokens_details: { cached_tokens: 100 } });
    rpc.mockImplementation(async (name: string, args: { p_estimate?: number }) => name === "reserve_ai_budget" ? granted(`r${args.p_estimate}`) : { data: true, error: null });
    const result = await withModelBudget(spec, async () => {
      await send(fetch, body(1000));
      await send(fetch, body(2000, 100));
      return { ok: true as const };
    });
    expect(result).toEqual({ ok: true });
    expect(calls("reserve_ai_budget")).toEqual([
      expect.objectContaining({ p_business: "b", p_scope: "attention.understand", p_estimate: 800, p_default_limit: 250_000 }),
      expect.objectContaining({ p_estimate: 520 }),
    ]);
    // (300-100) × 0.2 + 100 × 0.02 + 100 × 1.2, once per request, each on its own reservation
    expect(calls("settle_ai_budget")).toEqual(expect.arrayContaining([{ p_reservation: "r800", p_business: "b", p_actual: 162 }, { p_reservation: "r520", p_business: "b", p_actual: 162 }]));
    expect(calls("settle_ai_budget")).toHaveLength(2);
  });

  it("sends nothing when the budget is spent, cannot be checked, or the request has no price or no output limit", async () => {
    const inner = vi.fn(async () => json({ model: "gpt-5.6-luna" }));
    const run = (payload: string) => withModelBudget(spec, async () => {
      const response = await send(meteredFetch(inner), payload).catch(() => null);
      return response ? { ok: true as const } : { ok: false as const, reason: "provider" as const };
    });
    rpc.mockResolvedValueOnce({ data: { ok: false, reason: "exhausted" }, error: null });
    expect(await run(body(100))).toEqual({ ok: false, reason: "budget_exhausted" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    expect(await run(body(100))).toEqual({ ok: false, reason: "budget_unavailable" });
    rpc.mockRejectedValueOnce(new Error("network"));
    expect(await run(body(100))).toEqual({ ok: false, reason: "budget_unavailable" });
    expect(await run(JSON.stringify({ model: "unknown-model", max_output_tokens: 10 }))).toEqual({ ok: false, reason: "budget_unpriced" });
    expect(await run(JSON.stringify({ model: "gpt-5.6-luna", input: "no limit" }))).toEqual({ ok: false, reason: "budget_unpriced" });
    expect(inner).not.toHaveBeenCalled();
  });

  it("once a request is refused, refuses the rest of the work and answers with the refusal, even if the work carried on", async () => {
    const inner = vi.fn(async () => json({ model: "gpt-5.6-luna", usage: { input_tokens: 1, output_tokens: 1 } }));
    rpc.mockResolvedValueOnce({ data: { ok: false, reason: "exhausted" }, error: null });
    const result = await withModelBudget(spec, async () => {
      // A ranking that swallows its failure, then the reading itself.
      await send(meteredFetch(inner), body(100)).catch(() => null);
      await send(meteredFetch(inner), body(100)).catch(() => null);
      return { ok: true as const };
    });
    expect(result).toEqual({ ok: false, reason: "budget_exhausted" });
    expect(calls("reserve_ai_budget")).toHaveLength(1);
    expect(inner).not.toHaveBeenCalled();
  });

  it("charges the ceiling when a request may have been billed without an answer, and releases one the provider refused", async () => {
    await withModelBudget(spec, async () => {
      await send(meteredFetch(async () => { throw new Error("timeout"); }), body(1000)).catch(() => null);
      return { ok: false as const, reason: "timeout" as const };
    });
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 800 }]);
    rpc.mockClear();
    await withModelBudget(spec, async () => {
      await send(meteredFetch(async () => json({ error: "bad request" }, 400)), body(1000));
      return { ok: false as const, reason: "provider" as const };
    });
    expect(calls("release_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b" }]);
    expect(calls("settle_ai_budget")).toEqual([]);
  });

  it("settles an answer from a model without a price at the ceiling rather than at nothing", async () => {
    await withModelBudget(spec, async () => {
      await send(meteredFetch(async () => json({ model: "some-new-model", usage: { input_tokens: 10, output_tokens: 10 } })), body(1000));
      return { ok: true as const };
    });
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 800 }]);
  });

  it("returns the answer when a reservation cannot be closed, and records that on the platform's health page", async () => {
    rpc.mockImplementation(async (name: string) => name === "reserve_ai_budget" ? granted() : name === "settle_ai_budget" ? { data: null, error: { message: "down" } } : { error: null });
    const result = await withModelBudget(spec, async () => {
      await send(answered({ input_tokens: 10, output_tokens: 10 }), body(1000));
      return { ok: true as const };
    });
    expect(result).toEqual({ ok: true });
    expect(system).toHaveBeenCalledWith("system.ai_budget", "not_closed", { businessId: "b", reason: "attention.understand:settle" });
  });

  it("does not hide a work's own error", async () => {
    await expect(withModelBudget(spec, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  });
});
