import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "@/test/memory-db";

/** Phase 6 reflection and note decisions against the in-memory database; the model and the coordinator are mocked. */
const open = (r: Row) => r.state === "proposed" || r.state === "executing";
const memory = memoryDb({
  unique: { business_proposed_actions: (r, v) => open(r) && r.business_id === v.business_id && r.source_kind === v.source_kind && r.source_id === v.source_id },
  defaults: { business_proposed_actions: rows => ({ id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, state: "proposed", failure: null,
    receipt_id: null, decided_at: null, executed_at: null, created_at: new Date(NOW).toISOString() }) },
  rpc: {
    claim_learning_runs: (_a, store) => {
      const runs = (store.business_learning_runs ??= []);
      for (const b of store.businesses.filter(b => b.learning_reflection)) if (!runs.some(r => r.business_id === b.id))
        runs.push({ id: `run-${runs.length + 1}`, business_id: b.id, status: "running", attempts: 0 });
      const due = runs.filter(r => r.status === "running");
      for (const r of due) r.attempts = Number(r.attempts) + 1;
      return { data: due.map(r => ({ ...r })) };
    },
    finish_learning_run: (a, store) => {
      const run = store.business_learning_runs.find(r => r.id === a.p_run)!;
      const result = a.p_result as { status: string; code?: string; factsHash?: string; notes?: Row[] };
      Object.assign(run, { status: result.status, failure: result.status === "failed" ? result.code : null, facts_hash: result.factsHash ?? null });
      for (const note of result.notes ?? []) (store.business_learning_notes ??= []).push({ ...note, id: `note-${store.business_learning_notes.length + 1}`, business_id: a.p_business,
        run_id: run.id, state: "open", business_learning_runs: { prompt_hash: "a".repeat(64) } });
      return { data: result.status };
    },
    decide_learning_note: (a, store) => {
      const note = store.business_learning_notes.find(n => n.id === a.p_note)!;
      if (a.p_decision === "accept" && !(store.business_proposed_actions ?? []).some(p => p.id === a.p_action && p.learning_note_id === note.id)) return { data: null, error: { message: "result_not_stored" } };
      Object.assign(note, { state: a.p_decision === "accept" ? "accepted" : "dismissed", action_id: a.p_action });
      return { data: note.state };
    },
  },
});
const { db, store } = memory;

const m = vi.hoisted(() => ({ reflect: vi.fn(), prepare: vi.fn(), events: vi.fn(), budget: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => db }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: async () => ({ user: { id: USER }, db }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async () => ({ business: { id: BUSINESS, name: "B" } }) }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", () => ({ readBusinessSources: async () => ({ agent: { instructions: "" },
  grounding: { knowledge: { records: (store.knowledge_entries ?? []).map(k => ({ id: k.id, title: k.title, body: k.body })) }, products: { records: [] }, services: { records: [] } } }) }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: m.budget }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("./reflection", async original => ({ ...await original<typeof import("./reflection")>(), reflect: m.reflect }));

import { decideLearningNote, loadLearning, runLearningReflections, weekOf } from "./learning-service";
import { ownerAccess } from "./proactive-actions-service";

const BUSINESS = "00000000-0000-4000-8000-0000000000b1", USER = "00000000-0000-4000-8000-0000000000a1";
const K1 = "00000000-0000-4000-8000-00000000a001", K2 = "00000000-0000-4000-8000-00000000a002";
const NOW = Date.parse("2026-12-10T10:00:00Z");
const duplicateEntries = () => [
  { id: K1, business_id: BUSINESS, title: "Dërgesa", body: "3 ditë", is_active: true, source: { kind: "owner" }, owner_edited_at: null, updated_at: "2026-12-01T00:00:00Z" },
  { id: K2, business_id: BUSINESS, title: "dërgesa", body: "3 ditë", is_active: true, source: { kind: "website" }, owner_edited_at: null, updated_at: "2026-12-02T00:00:00Z" }];
const change = { kind: "proposed_change", statement: "Fik kopjen e importuar të dërgesës.", evidence: [`knowledge:${K1}`, `knowledge:${K2}`], uncertainty: null,
  change: { operation: "knowledge.save", input: { id: K2, is_active: false } }, signature: "b".repeat(64) };
const points = () => m.events.mock.calls.flatMap(([list]) => (list as { capability: string; point: string; reason?: string }[]).map(e => `${e.point}${e.reason ? `:${e.reason}` : ""}`));

beforeEach(() => {
  vi.clearAllMocks();
  memory.reset();
  store.businesses = [{ id: BUSINESS, name: "B", learning_reflection: true, proactive_actions: true }];
  store.knowledge_entries = [];
  m.budget.mockImplementation(async (_spec: unknown, call: () => Promise<unknown>) => call());
  m.reflect.mockResolvedValue({ ok: true, reflection: { notes: [change], dropped: [] } });
  m.prepare.mockImplementation(async (_b: string, _u: string, key: string, input: unknown) => ({ version: 1, key, input, snapshot: {}, requestId: "r", preview: { fields: [{ label: "Aktive", before: true, after: false }] } }));
});

describe("weekly reflection", () => {
  it("skips without a model call when there is nothing to review", async () => {
    expect(await runLearningReflections(NOW)).toMatchObject({ claimed: 1, skipped: 1 });
    expect(m.reflect).not.toHaveBeenCalled();
    expect(points()).toEqual(["skipped:nothing_to_review"]);
  });

  it("reflects once over the computed experience and memory check, stores the checked notes, and skips an unchanged week", async () => {
    store.knowledge_entries = duplicateEntries();
    expect(await runLearningReflections(NOW)).toMatchObject({ done: 1 });
    const input = m.reflect.mock.calls[0][0];
    expect(input.consolidation.items).toEqual([expect.objectContaining({ kind: "duplicate", keep: `knowledge:${K1}` })]);
    expect(input.offered.map((o: { key: string }) => o.key)).toContain("knowledge.save");
    expect(store.business_learning_notes).toHaveLength(1);
    // A new week with the same computed input: no model call.
    store.business_learning_runs.push({ id: "run-next", business_id: BUSINESS, status: "running", attempts: 0 });
    store.business_learning_runs[0].created_at = "2026-12-01T00:00:00Z";
    await runLearningReflections(NOW + 7 * 86_400_000);
    expect(m.reflect).toHaveBeenCalledTimes(1);
    expect(store.business_learning_runs.find(r => r.id === "run-next")).toMatchObject({ status: "skipped" });
  });

  it("offers no operation where proposals are off, and records a model failure as a failed run", async () => {
    store.knowledge_entries = duplicateEntries();
    store.businesses[0].proactive_actions = false;
    m.reflect.mockResolvedValue({ ok: false, reason: "timeout" });
    expect(await runLearningReflections(NOW)).toMatchObject({ failed: 1 });
    expect(m.reflect.mock.calls[0][0].offered).toEqual([]);
    expect(store.business_learning_runs[0]).toMatchObject({ status: "failed", failure: "timeout" });
  });

  it("claims nothing for a business with reflection off", async () => {
    store.businesses[0].learning_reflection = false;
    expect(await runLearningReflections(NOW)).toMatchObject({ claimed: 0 });
  });

  it("keys runs by the Monday of the week", () => expect(weekOf(Date.parse("2026-12-10T10:00:00Z"))).toBe("2026-12-07"));
});

describe("the owner's decisions on notes", () => {
  const access = () => ownerAccess("b");
  const seed = async () => { store.knowledge_entries = duplicateEntries(); await runLearningReflections(NOW); return store.business_learning_notes[0].id as string; };

  it("accepting a proposed change stores a Phase 4 proposal from the note and executes nothing", async () => {
    const id = await seed();
    const decided = await decideLearningNote(await access(), id, "accept", NOW);
    expect(decided).toMatchObject({ status: "accepted", action: { source: { kind: "learning", id }, state: "proposed", operation: "knowledge.save" } });
    expect(store.business_proposed_actions[0]).toMatchObject({ source_kind: "learning", learning_note_id: id, rationale: change.statement, input: { id: K2, is_active: false } });
    expect(m.prepare).toHaveBeenCalledWith(BUSINESS, USER, "knowledge.save", { id: K2, is_active: false }, undefined);
    expect(store.business_learning_notes[0]).toMatchObject({ state: "accepted" });
    await expect(decideLearningNote(await access(), id, "accept", NOW)).rejects.toMatchObject({ code: "not_open" });
  });

  it("dismissing changes nothing but the note", async () => {
    const id = await seed();
    expect(await decideLearningNote(await access(), id, "dismiss", NOW)).toEqual({ status: "dismissed" });
    expect(store.business_proposed_actions ?? []).toEqual([]);
  });

  it("refuses to accept a note that proposes no change, and leaves an unchanged change open", async () => {
    m.reflect.mockResolvedValue({ ok: true, reflection: { notes: [{ ...change, kind: "lesson", change: null }], dropped: [] } });
    const id = await seed();
    await expect(decideLearningNote(await access(), id, "accept", NOW)).rejects.toMatchObject({ code: "not_a_change" });
    m.reflect.mockResolvedValue({ ok: true, reflection: { notes: [change], dropped: [] } });
    memory.reset(); store.businesses = [{ id: BUSINESS, name: "B", learning_reflection: true, proactive_actions: true }];
    const changeId = await seed();
    m.prepare.mockResolvedValue({ version: 1, key: "knowledge.save", input: {}, snapshot: {}, requestId: "r", preview: { fields: [{ label: "Aktive", before: true, after: true }] } });
    expect(await decideLearningNote(await access(), changeId, "accept", NOW)).toEqual({ status: "unchanged", code: "unchanged" });
    expect(store.business_learning_notes[0].state).toBe("open");
  });

  it("is hidden while the switch is off", async () => {
    store.businesses[0].learning_reflection = false;
    expect(await loadLearning(await access(), NOW)).toEqual({ enabled: false });
  });
});
