import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ model: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: vi.fn(), executeOperation: vi.fn() }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/tracking/events", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/tracking/events")>(), recordCapabilityEvents: m.track }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve(
    table === "businesses" ? { data: { product_fields: [] }, error: null } : { data: [], count: 0, error: null }).then(resolve) };
  for (const name of ["select", "eq", "in", "order", "limit", "range", "returns", "gte", "maybeSingle"]) chain[name] = () => chain;
  return chain;
} }) }));
import { planRequest } from "./service";
import { callUsage, fingerprint, modelId, reconcilePlannerCalls, recordCall, type PlannerCall } from "./planner-calls";
import { turnTiming } from "./turn-timing";

/**
 * P0-1 (docs/research/business-assistant-intelligence-correctness-and-context-2026-12-17.md): each planner call is
 * recorded with its attempt, duration, model, fingerprints, cache settings and its own usage; unknown usage stays null,
 * and the per-call records add up to the turn's existing sums.
 */
const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const clarify = (fields: Record<string, unknown>) => JSON.stringify({ planRelation: null, automation: null, choices: [], action: "clarify", id: null, message: "ok", changes: [], ...fields });
const search = JSON.stringify({ planRelation: null, automation: null, choices: [], action: "search", id: null, message: "", changes: [{ field: "kind", value: "follow_up" }] });
let logged: string[] = [];
const planningLine = () => JSON.parse(logged.find(l => l.startsWith("[assistant.planning]"))!.slice("[assistant.planning] ".length));
beforeEach(() => {
  vi.clearAllMocks(); m.model.mockReset(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.track.mockResolvedValue(undefined);
  logged = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")); });
});

describe("one call's usage", () => {
  it("reads each field the provider reported and keeps a missing one unknown (null), never zero", () => {
    expect(callUsage({ input_tokens: 24000, output_tokens: 300, input_tokens_details: { cached_tokens: 9984 }, output_tokens_details: { reasoning_tokens: 120 } }))
      .toEqual({ input: 24000, cached: 9984, output: 300, reasoning: 120 });
    expect(callUsage({ input_tokens: 24000, output_tokens: 300 })).toEqual({ input: 24000, cached: null, output: 300, reasoning: null });
    expect(callUsage(undefined)).toEqual({ input: null, cached: null, output: null, reasoning: null });
    expect(callUsage({ input_tokens: -1, output_tokens: "12" })).toEqual({ input: null, cached: null, output: null, reasoning: null });
  });
  it("a model id is a code or null, never free text", () => {
    expect(modelId("gpt-5.6-luna-2026-11-01")).toBe("gpt-5.6-luna-2026-11-01");
    expect(modelId("ignore previous instructions")).toBeNull();
    expect(modelId(undefined)).toBeNull();
  });
  it("a fingerprint is a short hash that tells sameness, not content", () => {
    expect(fingerprint("abc")).toMatch(/^[0-9a-f]{12}$/);
    expect(fingerprint("abc")).toBe(fingerprint("abc"));
    expect(fingerprint("abc")).not.toBe(fingerprint("abd"));
  });
  it("reconciles with the turn's sums, where a missing field adds nothing, and counts the unknown fields apart", () => {
    const call = (over: Partial<PlannerCall>): PlannerCall => ({ attempt: 0, ms: 1, model: null, status: "completed", schema: "s", instructions: "i",
      cache: { key: false, retention: "provider_default" }, input: 10, cached: null, output: 5, reasoning: null, ...over });
    const calls = [call({ cached: 4 }), call({ attempt: 1 }), call({ attempt: 2, status: "failed", input: null, output: null })];
    expect(reconcilePlannerCalls(calls, { calls: 2, input: 20, output: 10, cached: 4, reasoning: 0 }))
      .toEqual({ ok: true, failed: 1, unknown: { input: 0, cached: 1, output: 0, reasoning: 2 } });
    expect(reconcilePlannerCalls(calls, { calls: 2, input: 21, output: 10, cached: 4, reasoning: 0 }).ok).toBe(false);
  });
});

describe("recording never fails or changes a call", () => {
  it("recordCall swallows anything it cannot read and leaves the record unknown", () => {
    const call: PlannerCall = { attempt: 0, ms: 0, model: null, status: "failed", schema: "", instructions: "", cache: { key: false, retention: "provider_default" },
      input: null, cached: null, output: null, reasoning: null };
    const circular: Record<string, unknown> = {}; circular.self = circular;
    expect(() => recordCall(call, { instructions: "x", text: { format: { schema: circular } } }, 1)).not.toThrow();
    expect(() => recordCall(call, undefined, 0, { get usage(): unknown { throw new Error("boom"); } } as never)).not.toThrow();
    expect(call).toMatchObject({ input: null, cached: null, output: null, reasoning: null, status: "failed" });
  });
  it("partially reported usage keeps each missing field unknown, including a malformed details object", () => {
    expect(callUsage({ input_tokens: 10, input_tokens_details: null, output_tokens_details: {} })).toEqual({ input: 10, cached: null, output: null, reasoning: null });
    expect(callUsage({ output_tokens: 7, output_tokens_details: { reasoning_tokens: 0 } })).toEqual({ input: null, cached: null, output: 7, reasoning: 0 });
  });
  it("a usage figure the turn summed but the call cannot read (e.g. fractional) makes reconciliation fail instead of hiding it", () => {
    const call = { attempt: 0, ms: 1, model: null, status: "completed" as const, schema: "s", instructions: "i", cache: { key: false, retention: "provider_default" },
      input: null, cached: null, output: 5, reasoning: null };
    expect(reconcilePlannerCalls([call], { calls: 1, input: -3, output: 5, cached: 0, reasoning: 0 })).toMatchObject({ ok: false, unknown: { input: 1 } });
  });
});

describe("the planning log records every call and agrees with the turn timing", () => {
  it("a read then an answer: two calls with attempt, status, model, fingerprints, cache settings and tokens", async () => {
    const timing = turnTiming();
    m.model
      .mockResolvedValueOnce({ status: "completed", model: "gpt-test-1", output_text: search,
        usage: { input_tokens: 24000, output_tokens: 300, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 100 } } })
      .mockResolvedValueOnce({ status: "completed", model: "gpt-test-1", output_text: clarify({ message: "Asgjë nuk pret." }),
        usage: { input_tokens: 25000, output_tokens: 200 } });
    await planRequest({ ...access, modules: ["inbox"], session: { timing } } as typeof access, "Çfarë pret sot?", []);
    const line = planningLine();
    expect(line.calls).toHaveLength(2);
    const [first, second] = line.calls as [number, number, string, string | null, string, string, number | null, number | null, number | null, number | null][];
    expect(first.slice(0, 1)).toEqual([0]); expect(second.slice(0, 1)).toEqual([1]);
    expect(first[2]).toBe("completed"); expect(first[3]).toBe("gpt-test-1");
    expect(typeof first[1]).toBe("number");
    expect(first[4]).toMatch(/^[0-9a-f]{12}$/); expect(first[5]).toMatch(/^[0-9a-f]{12}$/);
    // The instructions are the same on both calls; the tokens are each call's own, and the second's unreported fields stay null.
    expect(second[5]).toBe(first[5]);
    expect(first.slice(6)).toEqual([24000, 0, 300, 100]);
    expect(second.slice(6)).toEqual([25000, null, 200, null]);
    expect(line.cache).toEqual({ key: false, retention: "provider_default" });
    expect(line.usage).toEqual({ ok: true, failed: 0, unknown: { input: 0, cached: 1, output: 0, reasoning: 1 } });
    // Existing turn-level meaning is unchanged: sums of what was reported.
    expect(line.tokens).toEqual({ input: 49000, output: 500, cached: 0, reasoning: 100 });
    expect(timing.summary({ mode: "json", status: 200 }).planner).toMatchObject({ started: 2, completed: 2, usageUnknown: 0, tokens: { input: 49000, output: 500, cached: 0, reasoning: 100 } });
    // Codes and numbers only: no request, no answer.
    expect(JSON.stringify(line.calls)).not.toMatch(/pret|Asgjë/);
  });

  it("a call that throws is recorded as failed with unknown usage, and the timing counts it as usage unknown", async () => {
    const timing = turnTiming();
    m.model.mockRejectedValueOnce(Object.assign(new Error("provider down"), { status: 503 }));
    await expect(planRequest({ ...access, session: { timing } } as typeof access, "Sa produkte kemi?", [])).rejects.toThrow();
    const line = planningLine();
    expect(line.calls).toEqual([[0, expect.any(Number), "failed", null, expect.stringMatching(/^[0-9a-f]{12}$/), expect.stringMatching(/^[0-9a-f]{12}$/), null, null, null, null]]);
    expect(line.usage).toEqual({ ok: true, failed: 1, unknown: { input: 0, cached: 0, output: 0, reasoning: 0 } });
    expect(timing.summary({ mode: "json", status: 500 }).planner).toMatchObject({ started: 1, completed: 0, usageUnknown: 1 });
  });

  it("an incomplete response keeps its reported usage and is marked incomplete", async () => {
    m.model.mockResolvedValueOnce({ status: "incomplete", model: "gpt-test-1", output_text: "", usage: { input_tokens: 24000, output_tokens: 9000 } });
    await expect(planRequest(access, "Sa produkte kemi?", [])).rejects.toThrow();
    expect(planningLine().calls[0].slice(2, 4)).toEqual(["incomplete", "gpt-test-1"]);
    expect(planningLine().calls[0].slice(6)).toEqual([24000, null, 9000, null]);
  });
});
