import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ readWindow: vi.fn(), budget: vi.fn(), events: vi.fn(), sources: vi.fn() }));
vi.mock("./attention-findings", async original => ({ ...await original<typeof import("./attention-findings")>(), readWindow: m.readWindow }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: m.budget }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", async original => ({ ...await original<typeof import("@/lib/orchestration/business-context")>(), readBusinessSources: m.sources }));

import { businessFrame, observationStatus, parseFindingChoice, runBusiness, weekOf } from "./attention-findings-service";
import { supportText } from "@/components/business-assistant/attention-findings";
import type { SupabaseClient } from "@supabase/supabase-js";

/** A Supabase stand-in: each table read answers from `tables` (filters are recorded, not applied); rpc from `rpcs`. */
function fakeDb(tables: Record<string, unknown[]>, rpcs: Record<string, unknown>) {
  const calls: { rpc: string; args: Record<string, unknown> }[] = [];
  const chain = (table: string): unknown => new Proxy({}, { get: (_t, key) => key === "then"
    ? (resolve: (value: unknown) => void) => resolve({ data: tables[table] ?? [], error: null })
    : () => chain(table) });
  const db = { from: (table: string) => chain(table), rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ rpc: name, args });
    return { data: name in rpcs ? rpcs[name] : null, error: null };
  } };
  return { db: db as unknown as SupabaseClient, calls };
}
const RUN = "00000000-0000-4000-8000-0000000000aa";
const now = Date.parse("2026-12-09T05:00:00Z");
const lines = (customers: number) => ({
  conversations: Array.from({ length: customers }, (_, i) => ({ id: `c${i}`, customer_id: `k${i}` })),
  messages: Array.from({ length: customers }, (_, i) => ({ id: `m${i}`, conversation_id: `c${i}`, source: "customer", body: `mesazh ${i}`,
    customer_deleted_at: null, created_at: new Date(now - (i + 1) * 3_600_000).toISOString() })),
});
const sources = { agent: { instructions: "Rregull" }, business: { public_profile: null }, process: null, profileMemory: undefined, pins: [],
  grounding: { knowledge: { status: "complete", records: [{ id: "k1", title: "Dërgesa", body: "24 orë" }] }, products: { status: "no_match", records: [] },
    services: { status: "partial", records: [{ id: "s1", name: "Qepje", description: "" }] } } };

beforeEach(() => {
  vi.clearAllMocks();
  m.budget.mockImplementation(async (_spec: unknown, call: () => Promise<unknown>) => call());
  m.sources.mockResolvedValue(sources);
});

describe("the weekly run", () => {
  it("keys a run by the Monday of its week, whatever the hour", () => {
    expect(weekOf(Date.parse("2026-12-07T00:00:00Z"))).toBe("2026-12-07");
    expect(weekOf(Date.parse("2026-12-13T23:59:00Z"))).toBe("2026-12-07");
    expect(weekOf(Date.parse("2026-12-14T00:01:00Z"))).toBe("2026-12-14");
  });

  it("reads nothing for a week another worker holds or that is done", async () => {
    const { db, calls } = fakeDb(lines(20), { claim_attention_findings_run: null });
    expect(await runBusiness(db, "b", now)).toBe("skipped");
    expect(calls.map(c => c.rpc)).toEqual(["claim_attention_findings_run"]);
    expect(calls[0].args).toMatchObject({ p_week: "2026-12-07", p_pipeline: "attention-findings-2" });
    expect(m.readWindow).not.toHaveBeenCalled();
  });

  it("records too little data as unobserved, without a model call or a budget reservation", async () => {
    const { db, calls } = fakeDb(lines(3), { claim_attention_findings_run: RUN, finish_attention_findings_run: 0 });
    expect(await runBusiness(db, "b", now)).toEqual({ status: "unobserved", stored: 0 });
    expect(m.readWindow).not.toHaveBeenCalled();
    expect(m.budget).not.toHaveBeenCalled();
    const finish = calls.find(c => c.rpc === "finish_attention_findings_run")!.args;
    expect(finish).toMatchObject({ p_status: "unobserved", p_findings: [], p_summary: { customers: 3, coverage: 0 } });
    // The window was widened to 30 days before giving up.
    const summary = finish.p_summary as { window_from: string; window_to: string };
    expect(Date.parse(summary.window_to) - Date.parse(summary.window_from)).toBe(30 * 86_400_000);
    expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ capability: "assistant.attention_findings", point: "unobserved" })]);
  });

  it("stores a budget refusal as a failed run with its code, and nothing else", async () => {
    m.budget.mockResolvedValue({ ok: false, reason: "budget_exhausted" });
    const { db, calls } = fakeDb(lines(20), { claim_attention_findings_run: RUN, finish_attention_findings_run: 0 });
    expect(await runBusiness(db, "b", now)).toEqual({ status: "failed", failure: "budget_exhausted", stored: 0 });
    expect(calls.find(c => c.rpc === "finish_attention_findings_run")!.args).toMatchObject({ p_status: "failed", p_failure: "budget_exhausted", p_findings: [] });
  });

  it("stores findings with ids only from the window, their link, and the version of the records they rest on", async () => {
    m.readWindow.mockResolvedValue({ ok: true, status: "findings", denominators: { customers: 20, conversations: 20, customerMessages: 20 }, coverage: 1, read: [], trace: [],
      dropped: { below_support: 1 }, findings: [{ level: "pattern", statement: "S", consequence: "normal", because: null, wouldContradict: null, test: null,
        recommendation: "R", records: { relation: "contradicted", refs: ["knowledge:k1"] }, supporters: ["k1", "k2"], verifier: { supports: 2, contradicts: 0, unrelated: 0 },
        link: { id: "f1", by: "meaning" }, contradicting: [],
        citations: [{ ref: "m1", messageId: "m1", conversationId: "c1", customer: "k1", at: "2026-12-01T00:00:00Z", quote: "q1" },
          { ref: "m2", messageId: "m2", conversationId: "c2", customer: "k2", at: "2026-12-03T00:00:00Z", quote: "q2" }] }] });
    const { db, calls } = fakeDb(lines(20), { claim_attention_findings_run: RUN, finish_attention_findings_run: 1 });
    expect(await runBusiness(db, "b", now)).toEqual({ status: "findings", stored: 1 });
    const input = m.readWindow.mock.calls[0][0];
    expect(input.business).toMatchObject({ instructions: "Rregull", recordsComplete: false });
    expect(input.lines.every((l: { ref: string }) => /^m\d+$/.test(l.ref))).toBe(true);
    const finish = calls.find(c => c.rpc === "finish_attention_findings_run")!.args;
    expect(finish.p_summary).toMatchObject({ customers: 20, coverage: 1, dropped: { below_support: 1 } });
    expect(finish.p_findings).toEqual([expect.objectContaining({ link: "f1", linked_by: "meaning", knowledge_relation: "contradicted", knowledge_refs: ["knowledge:k1"],
      customers: ["k1", "k2"], newest_support_at: "2026-12-03T00:00:00Z", recommendation: "R",
      context_scope: expect.objectContaining({ records: { "knowledge:k1": expect.any(String) } }),
      evidence: [expect.objectContaining({ message_id: "m1", customer_id: "k1", quote: "q1" }), expect.objectContaining({ message_id: "m2" })] })]);
  });

  it("fails closed when the business context cannot be read", async () => {
    m.sources.mockRejectedValue(new Error("down"));
    const { db } = fakeDb(lines(20), { claim_attention_findings_run: RUN, finish_attention_findings_run: 0 });
    expect(await runBusiness(db, "b", now)).toEqual({ status: "failed", failure: "business_context_unavailable", stored: 0 });
    expect(m.readWindow).not.toHaveBeenCalled();
  });
});

describe("what the owner is shown", () => {
  const runs = (...statuses: string[]) => statuses.map((status, i) => ({ id: `r${i}`, status }));
  it("never calls a finding resolved: observed, not observed in the latest adequate run, or unobserved", () => {
    expect(observationStatus({ last_run_id: "r0" }, runs("findings", "findings"))).toBe("observed");
    expect(observationStatus({ last_run_id: "r1" }, runs("none", "findings"))).toBe("not_observed");
    expect(observationStatus({ last_run_id: "r1" }, runs("unobserved", "findings"))).toBe("unobserved");
    // A failed run says nothing: the latest run that read decides.
    expect(observationStatus({ last_run_id: "r1" }, runs("failed", "findings"))).toBe("observed");
  });

  it("states support as customers out of those who wrote, never as a share", () => {
    expect(supportText({ level: "pattern", safety: false, support: { customers: 4, exact: true, of: 23, contradicting: 2, unrelated: 0, allRuns: 4, allRunsExact: true, timesObserved: 1 } }))
      .toBe("4 klientë nga 23 që shkruan · 2 mesazhe kundër");
    // A quote without an identified customer makes the count a lower bound, never an extra customer.
    expect(supportText({ level: "pattern", safety: false, support: { customers: 2, exact: false, of: 46, contradicting: 0, unrelated: 0, allRuns: 2, allRunsExact: false, timesObserved: 1 } }))
      .toBe("të paktën 2 klientë nga 46 që shkruan");
    expect(supportText({ level: "hypothesis", safety: true, support: { customers: 1, exact: true, of: null, contradicting: 0, unrelated: 0, allRuns: 1, allRunsExact: true, timesObserved: 1 } })).toBe("1 klient");
  });

  it("gives the reading every record with its ref, and says when the read was partial", () => {
    const frame = businessFrame(sources as never);
    expect(frame.records.map(r => r.ref)).toEqual(["knowledge:k1", "service:s1"]);
    expect(frame.recordsComplete).toBe(false);
  });

  it("accepts only a known choice on a finding id", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(parseFindingChoice({ slug: "s", findingId: id, state: "useful" })).toEqual({ slug: "s", findingId: id, choice: { state: "useful" } });
    expect(parseFindingChoice({ slug: "s", findingId: id, state: "dismissed", reason: "incorrect" })?.choice).toEqual({ state: "dismissed", reason: "incorrect" });
    for (const bad of [{ slug: "s", findingId: "x", state: "useful" }, { slug: "s", findingId: id, state: "dismissed" }, { slug: "s", findingId: id, state: "snoozed" },
      { slug: "s", findingId: id, state: "useful", reason: "incorrect" }, { findingId: id, state: "useful" }, null])
      expect(parseFindingChoice(bad)).toBeNull();
  });
});
