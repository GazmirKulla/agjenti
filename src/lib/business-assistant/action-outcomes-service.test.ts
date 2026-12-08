import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, recordActionOutcome } from "@/test/memory-db";

const m = vi.hoisted(() => ({ events: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
const memory = memoryDb({ rpc: { record_action_outcome: recordActionOutcome } });
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => memory.db }));

import { evaluateActions, runActionOutcomes, type OutcomeAction } from "./action-outcomes-service";

const BUSINESS = "b1", OTHER = "b2";
const EXECUTED = "2026-12-10T10:00:00.000Z";
const at = (days: number) => Date.parse(EXECUTED) + days * 86_400_000;
const iso = (days: number) => new Date(at(days)).toISOString();
const pause: OutcomeAction = { id: "a1", state: "executed", operation: "conversation.pause", input: { id: "c1" }, source_kind: "reading", source_id: "u1",
  receipt_id: "r1", executed_at: EXECUTED, decided_at: EXECUTED };
const save: OutcomeAction = { id: "a2", state: "executed", operation: "knowledge.save", input: { title: "Kthimet", body: "14 ditë" }, source_kind: "finding", source_id: "f1",
  receipt_id: "r2", executed_at: EXECUTED, decided_at: EXECUTED };
const events = () => m.events.mock.calls.flatMap(([list]) => (list as { capability: string; point: string }[]).map(e => `${e.capability}:${e.point}`));

beforeEach(() => {
  vi.clearAllMocks();
  memory.reset();
  memory.store.businesses = [{ id: BUSINESS, proactive_actions: true }, { id: OTHER, proactive_actions: false }];
  memory.store.business_proposed_actions = [{ ...pause, business_id: BUSINESS, updated_at: EXECUTED }, { ...save, business_id: BUSINESS, updated_at: EXECUTED }];
  memory.store.business_operation_receipts = [
    { id: "r1", business_id: BUSINESS, state: "completed", operation: "conversation.pause", result: {} },
    // A new knowledge entry: the receipt names the id it created.
    { id: "r2", business_id: BUSINESS, state: "completed", operation: "knowledge.save", result: { id: "k-new" } }];
  memory.store.conversations = [{ id: "c1", business_id: BUSINESS, status: "paused", updated_at: iso(1) }];
  memory.store.knowledge_entries = [{ id: "k-new", business_id: BUSINESS, updated_at: EXECUTED }];
  memory.store.business_attention_understandings = [{ id: "u1", business_id: BUSINESS, source_id: "unanswered:c1" }];
  memory.store.business_attention_episodes = [{ business_id: BUSINESS, source_id: "unanswered:c1", observed_at: iso(-1), resolved_at: null, stopped_at: null },
    { business_id: OTHER, source_id: "unanswered:c1", observed_at: iso(-1), resolved_at: iso(1), stopped_at: null }];
  memory.store.business_attention_findings = [{ id: "f1", business_id: BUSINESS, last_run_id: "run-0" }];
  memory.store.business_attention_finding_runs = [{ id: "run-0", business_id: BUSINESS, status: "findings", finished_at: iso(-2), created_at: iso(-2) }];
});

describe("evaluateActions", () => {
  it("records a history entry only when the outcome changes, newest first", async () => {
    const first = await evaluateActions(BUSINESS, [pause], at(1));
    expect(first.get("a1")).toMatchObject({ stored: true, latest: { verdict: "pending", execution: "confirmed", effect: "persisted", situation: "persisting" } });
    await evaluateActions(BUSINESS, [pause], at(1.5));
    expect(memory.store.business_action_outcomes).toHaveLength(1);

    const later = await evaluateActions(BUSINESS, [pause], at(4));
    expect(later.get("a1")).toMatchObject({ latest: { verdict: "no_change", coverage: { days: 4, openEpisodes: 1 } } });
    memory.store.business_attention_episodes[0].resolved_at = iso(5);
    const resolved = await evaluateActions(BUSINESS, [pause], at(6));
    expect(resolved.get("a1")!.history.map(h => h.verdict)).toEqual(["improved", "no_change", "pending"]);
    expect(memory.store.business_action_outcomes).toHaveLength(3);
    expect(events()).toEqual(["system.action_outcome:pending", "system.action_outcome:no_change", "system.action_outcome:improved"]);
  });

  it("never reads another business's episodes, records or receipts", async () => {
    const result = await evaluateActions(BUSINESS, [pause], at(4));
    expect(result.get("a1")!.latest.situation).toBe("persisting");
    memory.store.business_operation_receipts[0].business_id = OTHER;
    expect((await evaluateActions(BUSINESS, [pause], at(4))).get("a1")!.latest).toMatchObject({ execution: "missing", verdict: "execution_uncertain" });
  });

  it("finds a created record through the receipt, and a finding's later covered run", async () => {
    memory.store.business_attention_finding_runs.push({ id: "run-1", business_id: BUSINESS, status: "none", finished_at: iso(6), created_at: iso(6) });
    expect((await evaluateActions(BUSINESS, [save], at(7))).get("a2")!.latest).toMatchObject({ effect: "persisted", situation: "resolved", verdict: "improved",
      coverage: { coveredRuns: 1 }, reasons: expect.arrayContaining(["correlation_only"]) });
    memory.store.knowledge_entries = [];
    expect((await evaluateActions(BUSINESS, [save], at(8))).get("a2")!.latest.effect).toBe("removed");
  });

  it("does not measure actions that never ran, and stops observing after the window, keeping the history", async () => {
    expect((await evaluateActions(BUSINESS, [{ ...pause, state: "rejected" }], at(1))).size).toBe(0);
    await evaluateActions(BUSINESS, [pause], at(4));
    memory.store.business_attention_episodes[0].resolved_at = iso(40);
    const late = await evaluateActions(BUSINESS, [pause], at(40));
    expect(late.get("a1")!.latest.verdict).toBe("no_change");
    expect(memory.store.business_action_outcomes).toHaveLength(1);
  });

  it("still evaluates before the migration, and keeps nothing", async () => {
    const before = memoryDb({ missing: new Set(["business_action_outcomes", "record_action_outcome"]) });
    Object.assign(before.store, memory.store);
    const result = await evaluateActions(BUSINESS, [pause], at(4), before.db);
    expect(result.get("a1")).toMatchObject({ stored: false, latest: { verdict: "no_change" }, history: [] });
    expect(m.events).not.toHaveBeenCalled();
  });
});

describe("runActionOutcomes (daily job)", () => {
  it("evaluates only businesses with proactive actions on", async () => {
    memory.store.business_proposed_actions.push({ ...pause, id: "a9", business_id: OTHER, updated_at: EXECUTED });
    expect(await runActionOutcomes(at(4))).toEqual({ installed: true, businesses: 1, evaluated: 2, failed: 0 });
    expect(new Set(memory.store.business_action_outcomes.map(r => r.business_id))).toEqual(new Set([BUSINESS]));
  });
});
