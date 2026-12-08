import { beforeEach, describe, expect, it, vi } from "vitest";
import { askOwnerForAction, claimActionContinuations, finishActionContinuation, memoryDb, type Row } from "@/test/memory-db";

/**
 * Phase 6 continuation flow against the in-memory database. The rpc handlers follow the migration's functions (their
 * SQL is tested by scripts/ai/test-learning-adaptation-sql.py); the model and the coordinator are mocked.
 */
const open = (r: Row) => r.state === "proposed" || r.state === "executing";
const memory = memoryDb({
  unique: { business_proposed_actions: (r, v) => open(r) && r.business_id === v.business_id && r.source_kind === v.source_kind && r.source_id === v.source_id },
  defaults: { business_proposed_actions: rows => ({ id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, state: "proposed", failure: null,
    receipt_id: null, decided_at: null, executed_at: null, created_at: new Date(NOW).toISOString() }) },
  rpc: {
    ask_owner_for_action: askOwnerForAction, claim_action_continuations: claimActionContinuations, finish_action_continuation: finishActionContinuation,
  },
});
const { db, store } = memory;

const m = vi.hoisted(() => ({ draft: vi.fn(), prepare: vi.fn(), events: vi.fn(), budget: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => db }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: async () => ({ user: { id: USER }, db }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async (_u: string, slug: string) => slug === "b" ? { business: { id: BUSINESS, name: "B" } } : null }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", () => ({ readBusinessSources: async () => ({ agent: { instructions: "" },
  grounding: { knowledge: { records: (store.knowledge_entries ?? []).filter(k => k.is_active).map(k => ({ id: k.id, title: k.title, body: k.body })) },
    products: { records: [] }, services: { records: [] } } }) }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: m.budget }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("./proactive-actions", async original => ({ ...await original<typeof import("./proactive-actions")>(), draftAction: m.draft }));

import { proposeAction, loadActions } from "./proactive-actions-service";
import { resumeContinuations } from "./action-continuations-service";

const BUSINESS = "00000000-0000-4000-8000-0000000000b1", USER = "00000000-0000-4000-8000-0000000000a1";
const KNOWLEDGE = "00000000-0000-4000-8000-00000000a001", ANSWER = "00000000-0000-4000-8000-00000000a002", FINDING = "00000000-0000-4000-8000-00000000f001";
const NOW = Date.parse("2026-12-10T10:00:00Z");
const asked = { ok: true, action: { status: "insufficient_evidence", rationale: "Mungon afati.", missing: "Afati i kthimit", ask: { requestId: null, question: "Sa ditë keni për kthim?" } } };
const proposal = { ok: true, action: { status: "proposed", operation: "knowledge.save", input: { id: ANSWER, is_active: true }, rationale: "Përdor përgjigjen.", basis: ["r1"] } };
const points = () => m.events.mock.calls.flatMap(([list]) => (list as { capability: string; point: string; reason?: string }[])
  .map(e => `${e.capability.split(".")[1]}:${e.point}${e.reason ? `:${e.reason}` : ""}`));
const propose = () => proposeAction("b", { kind: "finding", id: FINDING }, undefined, NOW);
/** The trigger's effect: the owner answered the question as business knowledge. */
const answer = (scope = "business") => {
  const request = store.knowledge_requests[0];
  Object.assign(request, { status: "answered", scope, knowledge_entry_id: scope === "business" ? ANSWER : null });
  if (scope === "business") store.knowledge_entries.push({ id: ANSWER, business_id: BUSINESS, title: "Kthimet", body: "14 ditë", is_active: true });
  for (const c of store.knowledge_request_continuations.filter(c => c.request_id === request.id && c.state === "waiting"))
    Object.assign(c, scope === "business" ? { state: "ready" } : { state: "superseded", result_code: "answered_for_customers" });
};

beforeEach(() => {
  vi.clearAllMocks();
  memory.reset();
  store.businesses = [{ id: BUSINESS, proactive_actions: true, action_continuations: true }];
  store.knowledge_entries = [{ id: KNOWLEDGE, business_id: BUSINESS, title: "Dërgesa", body: "3 ditë", is_active: true }];
  store.knowledge_requests = [];
  store.business_attention_findings = [{ id: FINDING, business_id: BUSINESS, statement: "Klientët pyesin për kthimet.", recommendation: "Shto afatin e kthimit.",
    evidence: [{ conversation_id: "00000000-0000-4000-8000-00000000c001", quote: "A mund ta kthej?" }], knowledge_refs: [], last_run_id: "run-1" }];
  m.budget.mockImplementation(async (_spec: unknown, call: () => Promise<unknown>) => call());
  m.draft.mockResolvedValue(asked);
  m.prepare.mockImplementation(async (_b: string, _u: string, key: string, input: unknown) => ({ version: 1, key, input, snapshot: {}, requestId: "r", preview: { fields: [{ label: "Aktive", before: false, after: true }] } }));
});

describe("asking the owner (contract 2)", () => {
  it("offers the open questions to the draft only where continuations are on", async () => {
    store.knowledge_requests.push({ id: "00000000-0000-4000-8000-00000000d0ff", business_id: BUSINESS, question: "Ku jeni?", status: "open" });
    await propose();
    expect(m.draft.mock.calls[0][0].requests).toEqual([{ ref: "q1", id: "00000000-0000-4000-8000-00000000d0ff", question: "Ku jeni?" }]);
    store.businesses[0].action_continuations = false;
    store.knowledge_request_continuations = [];
    await propose();
    expect(m.draft.mock.calls[1][0].requests).toBeUndefined();
  });

  it("asks through Knowledge Requests and does not draft again while the question waits", async () => {
    expect(await propose()).toMatchObject({ status: "asked", requestId: store.knowledge_requests[0].id, question: "Sa ditë keni për kthim?" });
    expect(await propose()).toMatchObject({ status: "asked", question: "Sa ditë keni për kthim?" });
    expect(m.draft).toHaveBeenCalledTimes(1);
    expect(store.knowledge_requests).toHaveLength(1);
    expect(points()).toEqual(["proactive_actions:asked_owner"]);
  });

  it("an ask where continuations are off is never stored", async () => {
    store.businesses[0].action_continuations = false;
    m.draft.mockResolvedValue({ ok: true, action: { status: "insufficient_evidence", rationale: "Mungon.", missing: null } });
    expect(await propose()).toMatchObject({ status: "insufficient_evidence" });
    expect(store.knowledge_request_continuations ?? []).toEqual([]);
  });
});

describe("resuming after the answer", () => {
  it("does nothing while the question is open", async () => {
    await propose();
    expect(await resumeContinuations("b", undefined, NOW)).toEqual({ claimed: 0, resumed: 0, concluded: 0, retrying: 0, failed: 0 });
  });

  it("drafts again with the answer first among the records, without offering questions (no loop), and records resumed only with the stored proposal", async () => {
    await propose();
    answer();
    m.draft.mockResolvedValue(proposal);
    expect(await resumeContinuations("b", undefined, NOW)).toMatchObject({ claimed: 1, resumed: 1 });
    const input = m.draft.mock.calls[1][0];
    expect(input.requests).toBeUndefined();
    expect(input.source.records[0]).toMatchObject({ id: ANSWER, kind: "knowledge" });
    const [stored] = store.business_proposed_actions;
    expect(stored).toMatchObject({ state: "proposed", continuation_id: store.knowledge_request_continuations[0].id, requested_by: USER });
    expect(stored.basis).toContain(`knowledge:${ANSWER}`);
    expect(store.knowledge_request_continuations[0]).toMatchObject({ state: "resumed", result_action_id: stored.id });
    expect(points()).toContain("action_continuation:resumed");
    const view = await loadActions("b", undefined, NOW);
    expect(view).toMatchObject({ enabled: true, continuations: [{ state: "resumed", question: "Sa ditë keni për kthim?" }] });
  });

  it("is idempotent when the proposal was stored but the finish was lost: the retry finds its own proposal", async () => {
    await propose();
    answer();
    m.draft.mockResolvedValue(proposal);
    const continuation = store.knowledge_request_continuations[0];
    // A first request stored the proposal and stopped before finishing: the lease ran out and it is due again.
    store.business_proposed_actions = [{ id: "00000000-0000-4000-8000-00000000e001", business_id: BUSINESS, source_kind: "finding", source_id: FINDING,
      state: "proposed", continuation_id: continuation.id }];
    expect(await resumeContinuations("b", undefined, NOW)).toMatchObject({ resumed: 1 });
    expect(m.draft).toHaveBeenCalledTimes(1);
    expect(store.business_proposed_actions).toHaveLength(1);
    expect(continuation).toMatchObject({ state: "resumed", result_action_id: "00000000-0000-4000-8000-00000000e001" });
  });

  it("retries a model failure with backoff and fails after the attempts run out; nothing is proposed", async () => {
    await propose();
    answer();
    m.draft.mockResolvedValue({ ok: false, reason: "timeout" });
    const continuation = store.knowledge_request_continuations[0];
    for (let i = 0; i < 4; i++) { await resumeContinuations("b", undefined, NOW); expect(continuation.state).toBe("ready"); }
    await resumeContinuations("b", undefined, NOW);
    expect(continuation).toMatchObject({ state: "failed", result_code: "timeout", attempts: 5 });
    expect(store.business_proposed_actions ?? []).toEqual([]);
    expect(points().filter(p => p.startsWith("action_continuation"))).toEqual([...Array(4).fill("action_continuation:retrying:timeout"), "action_continuation:failed:timeout"]);
  });

  it.each([
    ["the recommendation is gone", () => { store.business_attention_findings = []; }, "source_gone"],
    ["the answer was turned off", () => { store.knowledge_entries.find(k => k.id === ANSWER)!.is_active = false; }, "knowledge_inactive"],
    ["the owner already has an open proposal for it", () => { store.business_proposed_actions = [{ id: "x", business_id: BUSINESS, source_kind: "finding", source_id: FINDING, state: "proposed", continuation_id: null }]; }, "already_open"],
  ])("revalidates before drafting: concluded when %s", async (_name, change, code) => {
    await propose();
    answer();
    change();
    await resumeContinuations("b", undefined, NOW);
    expect(store.knowledge_request_continuations[0]).toMatchObject({ state: "concluded", result_code: code });
    expect(m.draft).toHaveBeenCalledTimes(1);
  });

  it("concludes without a proposal when the new draft finds nothing to do", async () => {
    await propose();
    answer();
    m.draft.mockResolvedValue({ ok: true, action: { status: "no_action", rationale: "Tani është në rregull.", missing: null } });
    await resumeContinuations("b", undefined, NOW);
    expect(store.knowledge_request_continuations[0]).toMatchObject({ state: "concluded", result_code: "no_action" });
  });

  it("does not resume an answer given only for the customers who asked", async () => {
    await propose();
    answer("customer");
    expect(await resumeContinuations("b", undefined, NOW)).toMatchObject({ claimed: 0 });
    expect(store.knowledge_request_continuations[0]).toMatchObject({ state: "superseded" });
  });

  it("holds ready continuations while the switch is off, and resumes them when it is on again", async () => {
    await propose();
    answer();
    store.businesses[0].action_continuations = false;
    expect(await resumeContinuations("b", undefined, NOW)).toMatchObject({ claimed: 0 });
    expect(store.knowledge_request_continuations[0].state).toBe("ready");
  });
});
