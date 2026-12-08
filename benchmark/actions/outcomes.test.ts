import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, recordActionOutcome, type Row } from "@/test/memory-db";
import { ACTION_FORMAT } from "@/lib/business-assistant/proactive-actions";
import { withTransport, type TransportScope } from "../host/transport";

/**
 * Phase 4 → 5, end to end with a replayed model answer: a reading about a customer who asks for a person, the
 * Assistant's pause proposal (through the real Model Port and the server's checks), the owner's approval through
 * the coordinator's receipt, then the outcome as the monitor's episode moves over the following days. Only the
 * identity, the coordinator and the database are stand-ins; the drafting, checks, service and evaluator are production code.
 */
const BUSINESS = "00000000-0000-4000-8000-0000000000b1", USER = "00000000-0000-4000-8000-0000000000a1";
const READING = "00000000-0000-4000-8000-00000000d001", CONVERSATION = "00000000-0000-4000-8000-00000000c001";
const SITUATION = `unanswered:${CONVERSATION}`;
const DAY = 86_400_000;

const open = (r: Row) => r.state === "proposed" || r.state === "executing";
const memory = memoryDb({
  unique: { business_proposed_actions: (r, v) => open(r) && r.source_id === v.source_id },
  defaults: { business_proposed_actions: rows => ({ id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, state: "proposed", failure: null,
    receipt_id: null, decided_at: null, executed_at: null, created_at: new Date().toISOString() }) },
  rpc: { record_action_outcome: recordActionOutcome },
});
const m = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => memory.db }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: async () => ({ user: { id: USER }, db: memory.db }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async () => ({ business: { id: BUSINESS, name: "Dyqani" } }) }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", () => ({ readBusinessSources: async () => ({ agent: { instructions: "" },
  grounding: { knowledge: { records: [] }, products: { records: [] }, services: { records: [] } } }) }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: async (_spec: unknown, call: () => Promise<unknown>) => call() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/actions/operations/service", () => ({
  prepareOperation: async (_b: string, _u: string, key: string, input: Record<string, unknown>) =>
    ({ version: 1, key, input, snapshot: {}, requestId: "00000000-0000-4000-8000-0000000000f1", preview: { title: "Ndalo agjentin", fields: [] } }),
  executeOperation: m.execute,
}));

import { decideAction, loadActions, proposeAction } from "@/lib/business-assistant/proactive-actions-service";

const replay = (output: unknown): TransportScope =>
  ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: [{ format: ACTION_FORMAT, output }], recorded: [], calls: [], maxCalls: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  memory.reset();
  memory.store.businesses = [{ id: BUSINESS, proactive_actions: true }];
  memory.store.business_attention_understandings = [{ id: READING, business_id: BUSINESS, outcome: "action_recommended", action_label: "Merr bisedën",
    reason: "Klienti kërkon të flasë me një person.", evidence: "Dua të flas me dikë nga dyqani.", need: null, conversation_id: CONVERSATION, basis: [], source_id: SITUATION }];
  memory.store.business_attention_episodes = [{ business_id: BUSINESS, source_id: SITUATION, observed_at: new Date(Date.now() - DAY).toISOString(), resolved_at: null, stopped_at: null }];
  memory.store.conversations = [{ id: CONVERSATION, business_id: BUSINESS, status: "open", updated_at: new Date(Date.now() - DAY).toISOString() }];
  m.execute.mockImplementation(async () => {
    memory.store.business_operation_receipts = [{ id: "00000000-0000-4000-8000-0000000000f1", business_id: BUSINESS, state: "completed", operation: "conversation.pause", result: {} }];
    memory.store.conversations[0].status = "paused";
    return { message: "Agjenti u ndal në këtë bisedë.", path: "inbox" };
  });
});

describe("recommendation → proposed → approved → executed → measured (replayed model)", () => {
  it("keeps each stage apart and records the outcome history as the situation changes", async () => {
    const scope = replay({ decision: "propose", operation: "conversation.pause", inputJson: JSON.stringify({ id: CONVERSATION }),
      rationale: "Klienti kërkon një person; ndale agjentin që stafi ta marrë bisedën.", basis: ["e1"], missing: null });
    const proposed = await withTransport(scope, () => proposeAction("dyqani", { kind: "reading", id: READING }));
    expect(scope.calls.map(c => c.format)).toEqual([ACTION_FORMAT]);
    expect(proposed).toMatchObject({ status: "proposed", action: { stage: "proposed", outcome: "not_measured", evaluation: null } });
    const action = (proposed as { action: { id: string; previewHash: string } }).action;

    const executed = await decideAction("dyqani", action.id, "approve", action.previewHash);
    expect(executed).toMatchObject({ status: "executed", action: { stage: "executed", outcome: "pending",
      evaluation: { execution: "confirmed", effect: "persisted", situation: "persisting" } } });

    // Two days on, still unanswered: too early to call it unchanged.
    expect((await loadActions("dyqani", undefined, Date.now() + 2 * DAY))).toMatchObject({ actions: [{ outcome: "pending" }] });
    // Four days on: unchanged, with enough observation — measured, so "verified" as a stage.
    expect((await loadActions("dyqani", undefined, Date.now() + 4 * DAY))).toMatchObject({ actions: [{ outcome: "no_change", stage: "verified" }] });
    // Then the monitor sees a staff reply: resolved after the action (never "because of" it).
    memory.store.business_attention_episodes[0].resolved_at = new Date(Date.now() + 5 * DAY).toISOString();
    const view = await loadActions("dyqani", undefined, Date.now() + 6 * DAY);
    expect(view).toMatchObject({ actions: [{ outcome: "improved", stage: "verified", evaluation: { reasons: expect.arrayContaining(["correlation_only"]) } }] });
    expect((view as { actions: { history: { verdict: string }[] }[] }).actions[0].history.map(h => h.verdict)).toEqual(["improved", "no_change", "pending"]);
  });

  it("runs and measures nothing when the owner rejects", async () => {
    const scope = replay({ decision: "propose", operation: "conversation.pause", inputJson: JSON.stringify({ id: CONVERSATION }), rationale: "Ndale.", basis: ["e1"], missing: null });
    const proposed = await withTransport(scope, () => proposeAction("dyqani", { kind: "reading", id: READING }));
    const action = (proposed as { action: { id: string; previewHash: string } }).action;
    await decideAction("dyqani", action.id, "reject", action.previewHash);
    expect(await loadActions("dyqani", undefined, Date.now() + 6 * DAY)).toMatchObject({ actions: [{ state: "rejected", outcome: "not_measured", history: [] }] });
    expect(memory.store.business_action_outcomes ?? []).toEqual([]);
    expect(m.execute).not.toHaveBeenCalled();
  });
});
