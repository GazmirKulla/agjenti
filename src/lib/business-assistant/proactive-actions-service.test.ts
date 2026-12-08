import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The Phase 4 flow against an in-memory database that applies the filters the service sends, so the state changes
 * (claimed once, back to proposed on a changed preview, executed with its receipt) are the real ones. The model and
 * the existing coordinator are mocked: their own tests cover them.
 */
type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
const store: Record<string, Row[]> = {};
function query(table: string) {
  const filters: Filter[] = [];
  let op: "select" | "insert" | "update" = "select", values: Row = {}, mode: "many" | "single" | "maybe" = "many";
  const run = () => {
    const rows = (store[table] ??= []);
    if (op === "insert") {
      const open = (r: Row) => r.state === "proposed" || r.state === "executing";
      if (table === "business_proposed_actions" && rows.some(r => open(r) && r.business_id === values.business_id && r.source_kind === values.source_kind && r.source_id === values.source_id))
        return { data: null, error: { code: "23505" } };
      const row = { id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, state: "proposed", failure: null, receipt_id: null,
        decided_at: null, executed_at: null, created_at: new Date(NOW).toISOString(), ...values };
      rows.push(row);
      return { data: row, error: null };
    }
    const hit = rows.filter(r => filters.every(f => f(r)));
    if (op === "update") for (const r of hit) Object.assign(r, values);
    if (mode === "many") return { data: hit.map(r => ({ ...r })), error: null };
    if (mode === "single" && hit.length !== 1) return { data: null, error: { code: "PGRST116" } };
    return { data: hit[0] ? { ...hit[0] } : null, error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain, order: () => chain, limit: () => chain,
    insert: (v: Row) => { op = "insert"; values = v; return chain; },
    update: (v: Row) => { op = "update"; values = v; return chain; },
    eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return chain; },
    neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return chain; },
    in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return chain; },
    gt: (c: string, v: string) => { filters.push(r => String(r[c]) > v); return chain; },
    gte: (c: string, v: string) => { filters.push(r => String(r[c]) >= v); return chain; },
    lte: (c: string, v: string) => { filters.push(r => String(r[c]) <= v); return chain; },
    single: () => { mode = "single"; return chain; }, maybeSingle: () => { mode = "maybe"; return chain; },
    then: (resolve: (v: unknown) => void) => resolve(run()),
  };
  return chain;
}
const db = { from: query, rpc: async () => ({ data: true, error: null }) } as unknown as SupabaseClient;

const m = vi.hoisted(() => ({ draft: vi.fn(), prepare: vi.fn(), execute: vi.fn(), events: vi.fn(), budget: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => db }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: async () => ({ user: { id: USER }, db }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async (_u: string, slug: string) => slug === "b" ? { business: { id: BUSINESS, name: "B" } } : null }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", () => ({ readBusinessSources: async () => ({ agent: { instructions: "" },
  grounding: { knowledge: { records: [{ id: KNOWLEDGE, title: "Kthimet", body: "14 ditë" }] }, products: { records: [] }, services: { records: [] } } }) }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: m.budget }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: m.execute }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("./proactive-actions", async original => ({ ...await original<typeof import("./proactive-actions")>(), draftAction: m.draft }));

import { decideAction, loadActions, outcomeOf, proposeAction, unchanged, ActionError } from "./proactive-actions-service";
import { previewHash } from "./proactive-actions";

const BUSINESS = "00000000-0000-4000-8000-0000000000b1", USER = "00000000-0000-4000-8000-0000000000u1".replace("u", "a");
const KNOWLEDGE = "00000000-0000-4000-8000-00000000a001", FINDING = "00000000-0000-4000-8000-00000000f001";
const NOW = Date.parse("2026-12-10T10:00:00Z");
const prepared = (preview: unknown, requestId = "00000000-0000-4000-8000-0000000000r1".replace("r", "c")) =>
  ({ version: 1, key: "knowledge.save", input: { id: KNOWLEDGE, is_active: true }, snapshot: {}, requestId, preview });
const proposal = { ok: true, action: { status: "proposed", operation: "knowledge.save", input: { id: KNOWLEDGE, is_active: true }, rationale: "Aktivizo njohurinë.", basis: ["e1", "r1"] } };
const events = () => m.events.mock.calls.flatMap(([list]) => (list as { point: string; reason?: string }[]).map(e => e.reason ? `${e.point}:${e.reason}` : e.point));

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(store)) delete store[key];
  store.businesses = [{ id: BUSINESS, proactive_actions: true }];
  store.business_attention_findings = [{ id: FINDING, business_id: BUSINESS, statement: "Pyetje për kthimet pa përgjigje.", recommendation: "Shto njohuri.",
    evidence: [{ conversation_id: "00000000-0000-4000-8000-00000000c001", quote: "Si e kthej?" }], knowledge_refs: [`knowledge:${KNOWLEDGE}`], last_run_id: "run-1" }];
  m.budget.mockImplementation(async (_spec: unknown, call: () => Promise<unknown>) => call());
  m.draft.mockResolvedValue(proposal);
  m.prepare.mockResolvedValue(prepared({ before: false, after: true }));
  m.execute.mockResolvedValue({ message: "U ruajt.", path: "knowledge" });
});

const propose = () => proposeAction("b", { kind: "finding", id: FINDING }, undefined, NOW);
const hashOf = (preview: unknown) => previewHash("knowledge.save", { id: KNOWLEDGE, is_active: true }, preview);

describe("proposeAction", () => {
  it("is refused when the business's switch is off, before any model call", async () => {
    store.businesses[0].proactive_actions = false;
    await expect(propose()).rejects.toMatchObject({ status: 409, code: "disabled" });
    expect(m.draft).not.toHaveBeenCalled();
  });

  it("stores the coordinator's preview with basis refs mapped back to stored refs; asking again returns the same proposal", async () => {
    const first = await propose();
    expect(first).toMatchObject({ status: "proposed", action: { operation: "knowledge.save", state: "proposed", stage: "proposed", previewHash: hashOf({ before: false, after: true }),
      basis: ["conversation:00000000-0000-4000-8000-00000000c001", `knowledge:${KNOWLEDGE}`] } });
    expect(m.prepare).toHaveBeenCalledWith(BUSINESS, USER, "knowledge.save", { id: KNOWLEDGE, is_active: true }, undefined);
    expect(await propose()).toMatchObject({ status: "existing" });
    expect(m.draft).toHaveBeenCalledTimes(1);
    expect(events()).toEqual(["proposed"]);
  });

  it("records a refused answer as invalid with its code and stores nothing", async () => {
    m.draft.mockResolvedValue({ ok: true, action: { status: "invalid", code: "unknown_id" } });
    expect(await propose()).toEqual({ status: "failed", code: "unknown_id" });
    expect(store.business_proposed_actions ?? []).toEqual([]);
    expect(events()).toEqual(["invalid:unknown_id"]);
  });

  it("stores nothing when the prepared preview would change no field", async () => {
    m.prepare.mockResolvedValue(prepared({ fields: [{ label: "Titulli", before: "Kthimet", after: "Kthimet" }] }));
    expect(await propose()).toMatchObject({ status: "unchanged" });
    expect(store.business_proposed_actions ?? []).toEqual([]);
    expect(events()).toEqual(["unchanged"]);
  });

  it("a pause has no fields and is a real proposal", () => {
    expect(unchanged({ fields: [] })).toBe(false);
    expect(unchanged({ fields: [{ before: "Jo", after: "Po" }] })).toBe(false);
    expect(unchanged({ fields: [{ before: "a", after: "a" }, { before: null }] })).toBe(true);
  });

  it("stores nothing when the coordinator cannot prepare it", async () => {
    m.prepare.mockRejectedValue(new Error("x"));
    expect(await propose()).toEqual({ status: "failed", code: "not_preparable" });
    expect(store.business_proposed_actions ?? []).toEqual([]);
  });

  it("returns a model or budget failure as a failure", async () => {
    m.budget.mockResolvedValue({ ok: false, reason: "budget_exhausted" });
    expect(await propose()).toEqual({ status: "failed", code: "budget_exhausted" });
    expect(events()).toEqual(["failed:budget_exhausted"]);
  });

  it("refuses a reading that does not recommend an action", async () => {
    store.business_attention_understandings = [{ id: FINDING, business_id: BUSINESS, outcome: "no_action", reason: "r", basis: [] }];
    await expect(proposeAction("b", { kind: "reading", id: FINDING }, undefined, NOW)).rejects.toMatchObject({ code: "not_a_recommendation" });
  });

  it("does not read another business's source", async () => {
    store.business_attention_findings[0].business_id = "other";
    await expect(propose()).rejects.toMatchObject({ code: "source_not_found" });
  });
});

describe("decideAction", () => {
  const proposed = async () => (await propose() as { action: { id: string; previewHash: string } }).action;

  it("executes once, with the coordinator's receipt, only for the preview the owner saw", async () => {
    const action = await proposed();
    await expect(decideAction("b", action.id, "approve", "f".repeat(64), undefined, NOW)).rejects.toMatchObject({ code: "not_open" });
    const done = await decideAction("b", action.id, "approve", action.previewHash, undefined, NOW);
    expect(done).toMatchObject({ status: "executed", action: { state: "executed", stage: "executed", outcome: "pending" } });
    expect(m.execute).toHaveBeenCalledTimes(1);
    expect(store.business_proposed_actions[0]).toMatchObject({ state: "executed", receipt_id: prepared(null).requestId, decided_by: USER });
    await expect(decideAction("b", action.id, "approve", action.previewHash, undefined, NOW)).rejects.toBeInstanceOf(ActionError);
    expect(m.execute).toHaveBeenCalledTimes(1);
  });

  it("returns to proposed with the new preview when what would happen changed since the owner saw it", async () => {
    const action = await proposed();
    m.prepare.mockResolvedValue(prepared({ before: true, after: true }));
    const result = await decideAction("b", action.id, "approve", action.previewHash, undefined, NOW);
    expect(result).toMatchObject({ status: "changed", action: { state: "proposed", previewHash: hashOf({ before: true, after: true }) } });
    expect(m.execute).not.toHaveBeenCalled();
    expect(store.business_proposed_actions[0]).toMatchObject({ decided_by: null, decided_at: null });
  });

  it("closes a rejected proposal with no effect", async () => {
    const action = await proposed();
    expect(await decideAction("b", action.id, "reject", action.previewHash, undefined, NOW)).toMatchObject({ status: "rejected", action: { state: "rejected" } });
    expect(m.prepare).toHaveBeenCalledTimes(1);
    expect(m.execute).not.toHaveBeenCalled();
  });

  it("is failed when the coordinator refused before claiming, and uncertain when it threw after", async () => {
    const action = await proposed();
    m.execute.mockRejectedValueOnce(new Error("refused"));
    expect(await decideAction("b", action.id, "approve", action.previewHash, undefined, NOW)).toEqual({ status: "failed", code: "not_executed" });
    expect(store.business_proposed_actions[0]).toMatchObject({ state: "failed", failure: "not_executed" });

    store.business_proposed_actions = [];
    const again = await proposed();
    store.business_operation_receipts = [{ id: prepared(null).requestId, business_id: BUSINESS, state: "uncertain" }];
    m.execute.mockRejectedValueOnce(new Error("threw"));
    expect(await decideAction("b", again.id, "approve", again.previewHash, undefined, NOW)).toEqual({ status: "uncertain", code: "execution_uncertain" });
    expect(store.business_proposed_actions[0]).toMatchObject({ state: "uncertain" });
  });

  it("refuses an expired proposal and closes it when the list is read", async () => {
    const action = await proposed();
    const later = NOW + 8 * 86_400_000;
    await expect(decideAction("b", action.id, "approve", action.previewHash, undefined, later)).rejects.toMatchObject({ code: "not_open" });
    expect(await loadActions("b", undefined, later)).toMatchObject({ enabled: true, actions: [{ state: "expired" }] });
  });

  it("closes a stale proposal when a new one is asked for, instead of tripping the open index", async () => {
    await proposed();
    const later = NOW + 8 * 86_400_000;
    expect(await proposeAction("b", { kind: "finding", id: FINDING }, undefined, later)).toMatchObject({ status: "proposed" });
    expect(store.business_proposed_actions.map(r => r.state)).toEqual(["expired", "proposed"]);
  });

  it("is refused for another business's member", async () => {
    await expect(decideAction("other", "00000000-0000-4000-8000-000000000001", "approve", "a".repeat(64), undefined, NOW)).rejects.toMatchObject({ status: 403 });
  });
});

describe("outcomeOf", () => {
  const executed = { state: "executed" as const, source_kind: "finding" as const, source_id: FINDING, executed_at: "2026-12-10T10:00:00Z" };
  const findings = new Map([[FINDING, { lastRunId: "run-2" }]]);
  it("is verified only when a later finished run did not observe the finding again", () => {
    expect(outcomeOf(executed, findings, [])).toBe("pending");
    expect(outcomeOf(executed, findings, [{ id: "run-2", finishedAt: "2026-12-11T04:30:00Z", status: "findings" }])).toBe("not_verified");
    expect(outcomeOf(executed, findings, [{ id: "run-3", finishedAt: "2026-12-11T04:30:00Z", status: "none" }])).toBe("verified");
    expect(outcomeOf(executed, findings, [{ id: "run-3", finishedAt: "2026-12-11T04:30:00Z", status: "failed" }])).toBe("pending");
  });
  it("is not measured for readings or anything not executed", () => {
    expect(outcomeOf({ ...executed, source_kind: "reading" }, findings, [])).toBe("not_measured");
    expect(outcomeOf({ ...executed, state: "uncertain" }, findings, [])).toBe("not_measured");
  });
});
