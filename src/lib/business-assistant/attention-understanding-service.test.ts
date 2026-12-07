import { beforeEach, describe, expect, it, vi } from "vitest";

type Query = { table: string; filters: [string, string, unknown][]; insert?: Record<string, unknown> };
type Handler = (query: Query) => { data: unknown; error: unknown };
const queries: Query[] = [];
let handle: Handler;
/** A chainable stand-in for the Supabase query builder: records filters, answers through `handle`. */
function client() {
  return {
    from(table: string) {
      const query: Query = { table, filters: [] };
      queries.push(query);
      const answer = () => Promise.resolve(handle(query));
      const builder: Record<string, unknown> = {
        select: () => builder, order: () => builder, limit: () => builder,
        eq: (column: string, value: unknown) => { query.filters.push(["eq", column, value]); return builder; },
        neq: (column: string, value: unknown) => { query.filters.push(["neq", column, value]); return builder; },
        is: (column: string, value: unknown) => { query.filters.push(["is", column, value]); return builder; },
        insert: (row: Record<string, unknown>) => { query.insert = row; return builder; },
        single: answer, maybeSingle: answer,
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => answer().then(resolve, reject),
      };
      return builder;
    },
  };
}

const userDb = { ...client(), rpc: vi.fn() };
const service = client();
const structured = vi.fn();
const withModelBudget = vi.fn();
const recordCapabilityEvents = vi.fn();
const CONVERSATION = "11111111-2222-3333-4444-555555555555";
const SOURCE = `unanswered:${CONVERSATION}`;
let context: Record<string, unknown>;

vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => service }));
vi.mock("@/lib/ai/model", () => ({ structured }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget }));
vi.mock("@/lib/ai/prompts/files", () => ({ prompt: () => "instructions v1" }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents }));
vi.mock("@/lib/conversations/context", () => ({ loadConversationContext: async () => context }));
vi.mock("@/lib/knowledge/requests", () => ({ waitingInConversation: async () => [] }));
vi.mock("@/lib/agents/business-grounding", () => ({ readBusinessGrounding: async () => ({}) }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/discovery/load-process", () => ({ loadBusinessProcess: async () => ({ process: null }) }));
vi.mock("@/lib/discovery/business-process", () => ({ businessProcessContext: () => null }));
vi.mock("@/lib/orchestration/grounding-context", () => ({ processGroundingContext: async () => ({ products: [], services: [] }) }));

const { understandAttentionItem: understand } = await import("./attention-understanding-service");
const access = () => ({ db: userDb, userId: "u1", businessId: "b1", source: { kind: "conversation", id: CONVERSATION }, conversationId: CONVERSATION }) as never;
const understandAttentionItem = (slug: string, item: string) => understand(access(), slug, item);

const messages = [
  { id: "m2", source: "agent", body: "Po, e kemi.", customer_deleted_at: null, created_at: "2026-12-06T10:01:00Z" },
  { id: "m1", source: "customer", body: "A e keni xhaketën në M?", customer_deleted_at: null, created_at: "2026-12-06T10:00:00Z" },
];
const stored: Record<string, unknown>[] = [];
const recommend = { outcome: "action_recommended", action: "reply", reason: "Klienti pret përgjigje.", evidence: "A e keni xhaketën në M?", need: null, missing: null };

function database({ switchedOn = true, reuse = null as Record<string, unknown> | null, conflict = false } = {}): Handler {
  return query => {
    if (query.table === "businesses") return { data: { attention_understanding: switchedOn }, error: null };
    if (query.table === "messages") return { data: [...messages], error: null };
    if (query.insert) {
      if (conflict) return { data: null, error: { code: "23505" } };
      stored.push(query.insert);
      return { data: { created_at: "2026-12-07T09:00:00Z" }, error: null };
    }
    return { data: reuse, error: null };
  };
}
const filter = (table: string, column: string) => queries.filter(q => q.table === table).map(q => q.filters.find(f => f[1] === column)?.[2]);
const events = () => recordCapabilityEvents.mock.calls.map(([e]) => e[0].point);

beforeEach(() => {
  queries.length = 0; stored.length = 0;
  structured.mockReset(); withModelBudget.mockReset(); recordCapabilityEvents.mockReset();
  withModelBudget.mockImplementation(async (_spec, call: () => Promise<unknown>) => call());
  userDb.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  context = {
    conversation: { id: CONVERSATION, status: "active" }, customer: { linked: true },
    forms: { order: { enabled: true }, booking: { enabled: false, services: [] } },
    orders: [], bookings: [], processes: [], pendingOrder: null,
  };
  handle = database();
});

describe("understandAttentionItem", () => {
  it("is refused while the business has it switched off, before any model or budget", async () => {
    handle = database({ switchedOn: false });
    await expect(understandAttentionItem("s", SOURCE)).rejects.toMatchObject({ status: 403 });
    expect(withModelBudget).not.toHaveBeenCalled();
    expect(stored).toEqual([]);
  });

  it("stores a checked recommendation for this business and owner, read only from this business's rows", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    const result = await understandAttentionItem("s", SOURCE);
    expect(result).toMatchObject({ reused: false, basedOn: "m2", understanding: { outcome: "action_recommended", action: { id: "reply", href: `/b/s/inbox/${CONVERSATION}` } } });
    expect(stored).toEqual([expect.objectContaining({ business_id: "b1", user_id: "u1", source_id: SOURCE, based_on: "m2", contract: "attention-understanding-1",
      outcome: "action_recommended", action_id: "reply", evidence: "A e keni xhaketën në M?", failure: null })]);
    expect(filter("messages", "business_id")).toEqual(["b1"]);
    expect(filter("business_attention_understandings", "business_id")).toEqual(["b1", undefined]);
    expect(withModelBudget.mock.calls[0][0]).toMatchObject({ businessId: "b1", scope: "attention.understand", role: "assistant" });
    expect(events()).toEqual(["action_recommended"]);
  });

  it("does not offer a step from a module this owner cannot use, and refuses a reading that picks it", async () => {
    userDb.rpc.mockImplementation(async (_fn: string, args: { p_module: string }) => ({ data: args.p_module !== "orders", error: null }));
    structured.mockResolvedValue({ ok: true, value: { ...recommend, action: "create_order" } });
    const result = await understandAttentionItem("s", SOURCE);
    const offered = JSON.parse(structured.mock.calls[0][0].input).offeredActions.map((a: { id: string }) => a.id);
    expect(offered).toEqual(["reply"]);
    expect(result.understanding).toEqual({ outcome: "failed", failure: "invalid_reading" });
    expect(stored[0]).toMatchObject({ outcome: "failed", failure: "invalid_reading", reason: null });
    expect(events()).toEqual(["failed"]);
  });

  it("fails closed when the budget is spent or cannot be checked: no model call, a stored failure", async () => {
    for (const reason of ["budget_exhausted", "budget_unavailable"]) {
      withModelBudget.mockResolvedValueOnce({ ok: false, reason });
      expect((await understandAttentionItem("s", SOURCE)).understanding).toEqual({ outcome: "failed", failure: reason });
    }
    expect(structured).not.toHaveBeenCalled();
    expect(stored.map(r => r.failure)).toEqual(["budget_exhausted", "budget_unavailable"]);
  });

  it("maps a model failure to its own outcome", async () => {
    structured.mockResolvedValue({ ok: false, reason: "timeout" });
    expect((await understandAttentionItem("s", SOURCE)).understanding).toEqual({ outcome: "failed", failure: "timeout" });
  });

  it("reuses the stored reading for the same conversation state without asking the model again", async () => {
    handle = database({ reuse: { outcome: "action_recommended", action_id: "reply", action_label: "x", action_href: "/old", reason: "r", evidence: "A e keni xhaketën në M?",
      need: null, missing: null, based_on: "m2", created_at: "2026-12-07T08:00:00Z" } });
    const result = await understandAttentionItem("s", SOURCE);
    expect(result).toMatchObject({ reused: true, understanding: { action: { id: "reply", href: `/b/s/inbox/${CONVERSATION}` } } });
    expect(withModelBudget).not.toHaveBeenCalled();
    expect(stored).toEqual([]);
    const reuse = queries.find(q => q.table === "business_attention_understandings")!;
    expect(reuse.filters).toEqual(expect.arrayContaining([["eq", "based_on", "m2"], ["neq", "outcome", "failed"], ["eq", "business_id", "b1"]]));
    expect(events()).toEqual(["reused"]);
  });

  it("reads again when the stored step is no longer offered", async () => {
    handle = database({ reuse: { outcome: "action_recommended", action_id: "update_order:9", action_label: "x", action_href: "/old", reason: "r",
      evidence: "A e keni xhaketën në M?", need: null, missing: null, based_on: "m2", created_at: "2026-12-07T08:00:00Z" } });
    structured.mockResolvedValue({ ok: true, value: recommend });
    expect((await understandAttentionItem("s", SOURCE)).reused).toBe(false);
    expect(structured).toHaveBeenCalledOnce();
  });
});
