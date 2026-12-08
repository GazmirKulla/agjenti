import { beforeEach, describe, expect, it, vi } from "vitest";
import { askOwnerForAction, claimActionContinuations, finishActionContinuation, memoryDb, type Row } from "@/test/memory-db";
import { ACTION_FORMAT } from "@/lib/business-assistant/proactive-actions";
import { withTransport, type TransportScope } from "../host/transport";

/**
 * Phase 6, end to end with replayed model answers (no paid call): a finding whose action needs what only the owner knows;
 * the Assistant asks (contract 2, through the real Model Port and the server's checks); the owner answers as knowledge
 * (the trigger's effect); the recommendation is drafted again (contract 1, no question offered) and becomes a proposal
 * the owner approves like any other. The same structure is replayed with the model writing in Albanian, English and
 * Italian: the server reads structure and refs, never the language of the text.
 */
const BUSINESS = "00000000-0000-4000-8000-0000000000b1", USER = "00000000-0000-4000-8000-0000000000a1";
const FINDING = "00000000-0000-4000-8000-00000000f001", ANSWER = "00000000-0000-4000-8000-00000000a002";

const open = (r: Row) => r.state === "proposed" || r.state === "executing";
const memory = memoryDb({
  unique: { business_proposed_actions: (r, v) => open(r) && r.source_id === v.source_id },
  defaults: { business_proposed_actions: rows => ({ id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, state: "proposed", failure: null,
    receipt_id: null, decided_at: null, executed_at: null, created_at: new Date().toISOString() }) },
  rpc: { ask_owner_for_action: askOwnerForAction, claim_action_continuations: claimActionContinuations, finish_action_continuation: finishActionContinuation },
});
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => memory.db }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: async () => ({ user: { id: USER }, db: memory.db }) }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async () => ({ business: { id: BUSINESS, name: "Dyqani" } }) }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/orchestration/business-context", () => ({ readBusinessSources: async () => ({ agent: { instructions: "" },
  grounding: { knowledge: { records: (memory.store.knowledge_entries ?? []).map(k => ({ id: k.id, title: k.title, body: k.body })) }, products: { records: [] }, services: { records: [] } } }) }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: async (_spec: unknown, call: () => Promise<unknown>) => call() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/actions/operations/service", () => ({
  prepareOperation: async (_b: string, _u: string, key: string, input: Record<string, unknown>) =>
    ({ version: 1, key, input, snapshot: {}, requestId: "00000000-0000-4000-8000-0000000000f1", preview: { title: "Njohuri", fields: [{ label: "Aktive", before: false, after: true }] } }),
  executeOperation: vi.fn(),
}));

import { loadActions, proposeAction } from "@/lib/business-assistant/proactive-actions-service";
import { resumeContinuations } from "@/lib/business-assistant/action-continuations-service";

const replay = (outputs: unknown[]): TransportScope =>
  ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: outputs.map(output => ({ format: ACTION_FORMAT, output })), recorded: [], calls: [], maxCalls: outputs.length });

beforeEach(() => {
  memory.reset();
  memory.store.businesses = [{ id: BUSINESS, proactive_actions: true, action_continuations: true }];
  memory.store.knowledge_entries = [];
  memory.store.knowledge_requests = [];
  memory.store.business_attention_findings = [{ id: FINDING, business_id: BUSINESS, statement: "Disa klientë pyesin nëse mund ta kthejnë porosinë.",
    recommendation: "Shëno afatin e kthimit.", evidence: [{ conversation_id: "00000000-0000-4000-8000-00000000c001", quote: "A mund ta kthej?" }], knowledge_refs: [], last_run_id: "run-1" }];
});

const cases = [
  { language: "sq", question: "Sa ditë kanë klientët për ta kthyer një porosi?", rationale: "Biznesi nuk e ka shënuar afatin e kthimit.", after: "Aktivizo njohurinë me afatin e kthimit." },
  { language: "en", question: "How many days do customers have to return an order?", rationale: "The business has not stated a return period.", after: "Activate the return-period entry." },
  { language: "it", question: "Quanti giorni hanno i clienti per restituire un ordine?", rationale: "L'attività non ha indicato il periodo di reso.", after: "Attiva la voce sul periodo di reso." },
];

describe("finding → asked the owner → answered as knowledge → proposed again (replayed model)", () => {
  it.each(cases)("$language: the same structure leads to the same states", async ({ question, rationale, after }) => {
    const scope = replay([
      { decision: "insufficient_evidence", operation: null, inputJson: null, rationale, basis: ["e1"], missing: question, ask: { request: null, question } },
      { decision: "propose", operation: "knowledge.save", inputJson: JSON.stringify({ id: ANSWER, is_active: true }), rationale: after, basis: ["r1", "e1"], missing: null },
    ]);
    await withTransport(scope, async () => {
      expect(await proposeAction("dyqani", { kind: "finding", id: FINDING })).toMatchObject({ status: "asked", question });
      // The owner answers in Kreu as business knowledge: the request closes with the entry, the continuation is ready.
      Object.assign(memory.store.knowledge_requests[0], { status: "answered", scope: "business", knowledge_entry_id: ANSWER });
      memory.store.knowledge_entries.push({ id: ANSWER, business_id: BUSINESS, title: "Kthimet", body: "14 ditë", is_active: false });
      memory.store.knowledge_entries[0].is_active = true;
      memory.store.knowledge_request_continuations[0].state = "ready";
      expect(await resumeContinuations("dyqani")).toMatchObject({ resumed: 1 });
    });
    expect(scope.calls.map(c => c.format)).toEqual([ACTION_FORMAT, ACTION_FORMAT]);
    const view = await loadActions("dyqani");
    expect(view).toMatchObject({ enabled: true, actions: [{ stage: "proposed", rationale: after, basis: expect.arrayContaining([`knowledge:${ANSWER}`]) }],
      continuations: [{ state: "resumed", question }] });
  });

  it("an ask naming a question the server did not offer is refused and nothing is asked", async () => {
    const scope = replay([{ decision: "insufficient_evidence", operation: null, inputJson: null, rationale: "Mungon.", basis: ["e1"], missing: "afati", ask: { request: "q7", question: null } }]);
    expect(await withTransport(scope, () => proposeAction("dyqani", { kind: "finding", id: FINDING }))).toEqual({ status: "failed", code: "unknown_request" });
    expect(memory.store.knowledge_requests).toEqual([]);
  });
});
