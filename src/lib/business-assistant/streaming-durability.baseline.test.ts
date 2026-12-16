/**
 * D1 (approved 2026-12-16, docs/research/progressive-streaming-m0-rebase-verification.md §10): the stream's `begun`
 * status will be derived from the existing `session.timing`: it is emitted when `measure("begin")` ends without
 * throwing. `begun` means only "this request is durably recorded". It never means that a new model execution started:
 * a resend of a stored request also passes `begin` (the first attempt recorded it) and then gets today's 409 or
 * recovered answer without planning or charging again.
 *
 * This pins, on today's code and before M1 exists, every fact that rule relies on. The real request.ts and
 * persistence.ts run against an in-memory write_assistant_conversation (same contract as request-billing.test.ts,
 * which keeps proving billing in full); the planner and other services are mocked. No model, no network.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnPhase, TurnTiming } from "./turn-timing";

const m = vi.hoisted(() => ({
  plan: vi.fn(),
  charge: vi.fn<(business: string, conversation: string, request: string) => Promise<boolean>>(),
  legacy: vi.fn(async () => true),
  counted: new Set<string>(),
}));
vi.mock("@/lib/business-assistant/service", () => ({
  planRequest: m.plan, executeTicket: vi.fn(), openTicket: vi.fn(), prepareBookingSelection: vi.fn(), loadSelectedContext: vi.fn(),
}));
vi.mock("@/lib/billing/service", () => ({ loadBillingUsage: async () => ({ available: 100 }), consumeAssistantMessage: m.legacy, consumeAssistantReply: m.charge }));
vi.mock("@/lib/onboarding/assistant-chat", () => ({ onboardingTurn: async () => null, remindOnboarding: async (_a: unknown, _c: unknown, result: unknown) => result }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ composedAnswersOn: async () => true }));
vi.mock("@/lib/business-assistant/materials", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/business-assistant/materials")>(), resolveMaterials: async () => [],
}));
vi.mock("@/lib/business-assistant/request-relation", () => ({ isIndependentRequest: async () => false }));
vi.mock("@/lib/business-assistant/report-chart", () => ({ reportChartQuestion: async () => null, orderChartReply: vi.fn() }));
vi.mock("@/lib/business-assistant/briefing-intent", () => ({ briefingQuestion: async () => null }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: vi.fn(async () => null) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));

/** In-memory write_assistant_conversation: begin/finish/fail, request-id idempotency, revision check, pending lock. */
type Message = { seq: number; request_id: string; role: "user" | "assistant"; kind: string; content: string };
const store = vi.hoisted(() => ({
  conversation: { id: "", revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null as string | null, message_seq: 0 },
  messages: [] as Message[],
}));
const rpc = vi.fn(async (_name: string, args: { p_operation: string; p_revision: number | null; p_request: string; p_payload: { content?: string; outcome?: unknown } }) => {
  const c = store.conversation;
  if (args.p_operation === "begin") {
    if (store.messages.some(x => x.request_id === args.p_request && x.role === "user")) return { data: { duplicate: true, conversation: c }, error: null };
    if (c.revision !== args.p_revision) return { data: null, error: { message: "migo_revision_conflict" } };
    if (c.pending_request) return { data: null, error: { message: "migo_busy" } };
    store.messages.push({ seq: ++c.message_seq, request_id: args.p_request, role: "user", kind: "user", content: args.p_payload.content ?? "" });
    c.pending_request = args.p_request;
    c.revision++;
    return { data: { ...c }, error: null };
  }
  if (c.pending_request !== args.p_request) return { data: null, error: { message: "migo_request_conflict" } };
  store.messages.push({ seq: ++c.message_seq, request_id: args.p_request, role: "assistant",
    kind: args.p_operation === "fail" ? "interrupted" : args.p_payload.outcome ? "backend_outcome" : "normal", content: args.p_payload.content ?? "" });
  c.pending_request = null;
  c.revision++;
  return { data: { ...c }, error: null };
});
function from(table: string) {
  const filters: Record<string, unknown> = {};
  const result = () => {
    if (table === "assistant_conversations") return { data: { ...store.conversation }, error: null };
    if (table === "assistant_plan_snapshots") return { data: null, error: null };
    const rows = store.messages.filter(x => Object.entries(filters).every(([k, v]) => (x as Record<string, unknown>)[k] === v));
    return { data: rows, error: null };
  };
  const query = {
    select: () => query, order: () => query, limit: () => query, lt: () => query,
    eq: (key: string, value: unknown) => { if (!["conversation_id", "id", "business_id", "owner_user_id", "revision"].includes(key)) filters[key] = value; return query; },
    maybeSingle: async () => { const { data } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error: null }; },
    then: (ok: (value: unknown) => unknown, fail?: (error: unknown) => unknown) => Promise.resolve(result()).then(value => ({ ...value, data: Array.isArray(value.data) ? [...value.data].reverse() : value.data })).then(ok, fail),
  };
  return query;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc, from }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ from }) }));

import { answerAssistantRequest } from "./request";

const conversationId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";

/**
 * A TurnTiming that records phase boundaries and, at the moment `begin` ends, whether the request's own user message is
 * durably stored. `begunAt` is the D1 rule: the end of a `begin` that did not throw.
 */
function recordingTiming() {
  const events: { phase: TurnPhase; edge: "start" | "end"; failed?: boolean; recorded?: boolean }[] = [];
  const timing: TurnTiming = {
    async measure(phase, work) {
      events.push({ phase, edge: "start" });
      let failed = true;
      try { const value = await work(); failed = false; return value; }
      finally {
        events.push({ phase, edge: "end", failed,
          ...(phase === "begin" ? { recorded: store.messages.some(x => x.request_id === requestId && x.role === "user") } : {}) });
      }
    },
    planner: () => undefined, repair: () => undefined, summary: () => ({}),
  };
  const begun = () => events.filter(e => e.phase === "begin" && e.edge === "end" && !e.failed);
  return { timing, events, begun };
}
const ask = (timing: TurnTiming, revision = 0) => answerAssistantRequest(
  { slug: "demo", request: new Request("https://example.com"),
    access: { userId: "user", businessId: "business", modules: ["products"], catalogSource: "internal",
      session: { slug: "demo", request: new Request("https://example.com"), timing } } },
  { mode: "plan", text: "Sa porosi kam sot?", conversationId, requestId, revision },
);

beforeEach(() => {
  vi.clearAllMocks();
  store.conversation = { id: conversationId, revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null, message_seq: 0 };
  store.messages = [];
  m.plan.mockResolvedValue({ message: "Sot ke 3 porosi." });
  m.counted.clear();
  m.charge.mockImplementation(async (_business, conversation, request) => {
    const stored = store.messages.some(row => row.request_id === request && row.role === "assistant" && row.kind !== "interrupted");
    if (stored) m.counted.add(`${conversation}:${request}`);
    return stored;
  });
});

describe("D1: `begun` = the request is durably recorded (end of a successful `begin`)", () => {
  it("new request: begin ends once, after the request is stored and before any planning", async () => {
    const t = recordingTiming();
    m.plan.mockImplementationOnce(async () => {
      expect(t.begun()).toHaveLength(1); // begun precedes the planner
      return { message: "Sot ke 3 porosi." };
    });
    expect(await ask(t.timing)).toMatchObject({ message: "Sot ke 3 porosi." });
    expect(t.begun()).toEqual([{ phase: "begin", edge: "end", failed: false, recorded: true }]);
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);
  });

  it("duplicate still in progress: begun is truthful (stored by the first attempt), then today's 409; no second planning or charge", async () => {
    let release!: (value: unknown) => void;
    m.plan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = ask(recordingTiming().timing);
    await vi.waitFor(() => expect(m.plan).toHaveBeenCalled());
    const resend = recordingTiming();
    await expect(ask(resend.timing)).rejects.toMatchObject({ status: 409 });
    expect(resend.begun()).toEqual([{ phase: "begin", edge: "end", failed: false, recorded: true }]);
    // begun did not start a model execution: the resend reached no other phase.
    expect(resend.events.filter(e => e.phase !== "begin" && e.edge === "start").map(e => e.phase)).not.toContain("planner_model");
    release({ message: "Sot ke 3 porosi." });
    await first;
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);
  });

  it("recovered stored reply: begun, then today's recovered JSON body; no planning, no second charge", async () => {
    await ask(recordingTiming().timing);
    const resend = recordingTiming();
    const recovered = await ask(resend.timing);
    expect(resend.begun()).toHaveLength(1);
    // The same body the JSON path returns today; a stream's `done.result` must equal it.
    expect(Object.keys(recovered).sort()).toEqual(["message", "persistence", "recovered", "saved"]);
    expect(recovered).toMatchObject({ recovered: true, saved: false });
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);
    expect(m.charge.mock.calls.every(call => call[2] === requestId)).toBe(true);
    expect(m.legacy).not.toHaveBeenCalled();
  });

  it("a begin that fails (stale revision) is never begun, records nothing and plans nothing", async () => {
    const t = recordingTiming();
    await expect(ask(t.timing, 5)).rejects.toThrow();
    expect(t.begun()).toEqual([]);
    expect(t.events).toContainEqual({ phase: "begin", edge: "end", failed: true, recorded: false });
    expect(store.messages).toEqual([]);
    expect(m.plan).not.toHaveBeenCalled();
    expect(m.charge).not.toHaveBeenCalled();
  });

  it("a request recorded but failing later stays begun: its outcome is in the history, uncharged", async () => {
    const t = recordingTiming();
    m.plan.mockRejectedValueOnce(new Error("model down"));
    await expect(ask(t.timing)).rejects.toThrow();
    expect(t.begun()).toHaveLength(1);
    expect(store.messages.at(-1)).toMatchObject({ role: "assistant", kind: "interrupted" });
    expect(m.counted.size).toBe(0);
  });
});
