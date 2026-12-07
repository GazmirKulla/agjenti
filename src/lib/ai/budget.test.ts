import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
let model: string | null = "gpt-5.6-luna";
let usage: { model: string; input: number; output: number; cached: number }[] = [];
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc }) }));
vi.mock("./model-choice", () => ({ effectiveModel: async () => { if (!model) throw Error("no model"); return model; } }));
vi.mock("./usage", () => ({ measureAiUsage: async (_b: string, work: () => Promise<unknown>) => ({ value: await work(), usage }) }));

const { withModelBudget } = await import("./budget");
const spec = { businessId: "b", scope: "attention.understand", role: "assistant" as const, inputChars: 1000, maxOutputTokens: 500, defaultDailyMicroUsd: 250_000 };
const granted = { data: { ok: true, reservation: "r1" }, error: null };
const calls = (name: string) => rpc.mock.calls.filter(([fn]) => fn === name).map(([, args]) => args);

beforeEach(() => { rpc.mockReset(); model = "gpt-5.6-luna"; usage = []; });

describe("model budget", () => {
  it("reserves the over-estimate first, then settles to the measured cost", async () => {
    rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: true, error: null });
    usage = [{ model: "gpt-5.6-luna", input: 300, output: 100, cached: 100 }];
    const call = vi.fn(async () => ({ ok: true as const }));
    expect(await withModelBudget(spec, call)).toEqual({ ok: true });
    // 1000 chars × 0.2 + 500 tokens × 1.2 micro-USD
    expect(calls("reserve_ai_budget")).toEqual([expect.objectContaining({ p_business: "b", p_scope: "attention.understand", p_estimate: 800, p_default_limit: 250_000 })]);
    // (300-100) × 0.2 + 100 × 0.02 + 100 × 1.2
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 162 }]);
  });

  it("does not call the model when the budget is spent, cannot be checked, or the model has no price", async () => {
    const call = vi.fn(async () => ({ ok: true as const }));
    rpc.mockResolvedValueOnce({ data: { ok: false, reason: "exhausted" }, error: null });
    expect(await withModelBudget(spec, call)).toEqual({ ok: false, reason: "budget_exhausted" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    expect(await withModelBudget(spec, call)).toEqual({ ok: false, reason: "budget_unavailable" });
    rpc.mockRejectedValueOnce(new Error("network"));
    expect(await withModelBudget(spec, call)).toEqual({ ok: false, reason: "budget_unavailable" });
    model = "unknown-model";
    expect(await withModelBudget(spec, call)).toEqual({ ok: false, reason: "budget_unpriced" });
    model = null;
    expect(await withModelBudget(spec, call)).toEqual({ ok: false, reason: "budget_unpriced" });
    expect(call).not.toHaveBeenCalled();
  });

  it("charges the estimate when a request may have been billed without an answer, and releases when nothing was sent", async () => {
    rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: true, error: null });
    expect(await withModelBudget(spec, async () => ({ ok: false as const, reason: "timeout" as const }))).toEqual({ ok: false, reason: "timeout" });
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 800 }]);
    rpc.mockReset(); rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: true, error: null });
    await withModelBudget(spec, async () => ({ ok: false as const, reason: "unconfigured" as const }));
    expect(calls("release_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b" }]);
    rpc.mockReset(); rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: true, error: null });
    await expect(withModelBudget(spec, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 800 }]);
  });

  it("returns the answer even when the reservation cannot be closed (it expires, charged at its estimate)", async () => {
    rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: null, error: { message: "down" } });
    usage = [{ model: "gpt-5.6-luna", input: 10, output: 10, cached: 0 }];
    expect(await withModelBudget(spec, async () => ({ ok: true as const }))).toEqual({ ok: true });
  });

  it("settles a measured call to an unpriced model at the estimate rather than at nothing", async () => {
    rpc.mockResolvedValueOnce(granted).mockResolvedValue({ data: true, error: null });
    usage = [{ model: "some-new-model", input: 10, output: 10, cached: 0 }];
    await withModelBudget(spec, async () => ({ ok: true as const }));
    expect(calls("settle_ai_budget")).toEqual([{ p_reservation: "r1", p_business: "b", p_actual: 800 }]);
  });
});
