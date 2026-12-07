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
        or: (expression: string) => { query.filters.push(["or", expression, null]); return builder; },
        is: (column: string, value: unknown) => { query.filters.push(["is", column, value]); return builder; },
        gte: (column: string, value: unknown) => { query.filters.push(["gte", column, value]); return builder; },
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
let model = "gpt-5.6-luna";
vi.mock("@/lib/ai/model-choice", () => ({ effectiveModel: async () => model }));
vi.mock("@/lib/ai/prompts/files", () => ({ prompt: () => "instructions v1" }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents }));
vi.mock("@/lib/conversations/context", () => ({ loadConversationContext: async () => context }));
vi.mock("@/lib/knowledge/requests", () => ({ waitingInConversation: async () => [] }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
/** What the shared reader returns for the business: the records as stored, and the same records "ranked". */
let sources: { agent: { instructions: string; communication: unknown }; grounding: Record<"products" | "services" | "knowledge", { status: string; total: number; records: Record<string, unknown>[] }>;
  process: unknown; profileMemory: undefined; business: { name: string; timezone: string; public_profile: unknown } | null; pins: [] } | null;
let liveFacts: unknown[] | null = [];
const ranked: string[] = [];
vi.mock("@/lib/knowledge/live-facts", () => ({ liveFactsFor: async () => { if (!liveFacts) throw new Error("down"); return liveFacts; } }));
vi.mock("@/lib/orchestration/business-context", async () => {
  const actual = await vi.importActual<typeof import("@/lib/orchestration/business-context")>("@/lib/orchestration/business-context");
  return { businessSourcesVersion: actual.businessSourcesVersion,
    readBusinessSources: async () => { if (!sources) throw new Error("process_configuration_unavailable"); return sources; },
    rankBusinessContext: async (read: NonNullable<typeof sources>, focus: string) => {
      ranked.push(focus);
      return { instructions: read.agent.instructions, communication: read.agent.communication, businessProcess: null, profile: read.business?.public_profile,
        sources: { products: read.grounding.products, services: read.grounding.services, knowledge: read.grounding.knowledge } };
    } };
});

const { understandAttentionItem: understand } = await import("./attention-understanding-service");
let user = "u1";
let conversation: string | null = CONVERSATION;
const access = () => ({ db: userDb, userId: user, businessId: "b1", source: { kind: "conversation", id: CONVERSATION }, conversationId: conversation }) as never;
const understandAttentionItem = (slug: string, item: string) => understand(access(), slug, item);

const messages = [
  { id: "m2", source: "agent", body: "Po, e kemi.", customer_deleted_at: null, created_at: "2026-12-06T10:01:00Z" },
  { id: "m1", source: "customer", body: "A e keni xhaketën në M?", customer_deleted_at: null, created_at: "2026-12-06T10:00:00Z" },
];
const stored: Record<string, unknown>[] = [];
const recommend = { outcome: "action_recommended", action: "reply", reason: "Klienti pret përgjigje.", evidence: "A e keni xhaketën në M?", need: null, missing: null, basis: [] as string[] };

/** Stored rows answer later reads through the same filters the service sends, as the database would. */
let clock = "2026-12-07T09:00:00.000Z";
function database({ switchedOn = true } = {}): Handler {
  return query => {
    if (query.table === "businesses") return { data: { attention_understanding: switchedOn }, error: null };
    if (query.table === "messages") return { data: [...messages], error: null };
    if (query.insert) {
      stored.push({ ...query.insert, created_at: clock });
      return { data: { created_at: clock }, error: null };
    }
    const hit = stored.filter(row => query.filters.every(([op, column, value]) =>
      op === "or" ? column.split(",").some(part => { const [name, , ...rest] = part.split("."); return String(row[name]) === rest.join("."); }) :
      op === "eq" ? row[column] === value : op === "neq" ? row[column] !== value : op === "is" ? row[column] === value : String(row[column]) >= String(value)))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    return { data: hit ?? null, error: null };
  };
}
const filter = (table: string, column: string) => queries.filter(q => q.table === table).map(q => q.filters.find(f => f[1] === column)?.[2]);
const events = () => recordCapabilityEvents.mock.calls.map(([e]) => e[0].point);

function beforeEachSources() {
  sources = {
    agent: { instructions: "Xhaketat i porositim nga furnitori; afati 5 ditë.", communication: { tone: "i ngrohtë" } },
    grounding: {
      products: { status: "complete", total: 1, records: [{ id: "p1", name: "Xhaketë lëkure", price: "9000 ALL" }] },
      services: { status: "complete", total: 0, records: [] },
      knowledge: { status: "complete", total: 1, records: [{ id: "k1", title: "Madhësitë", body: "Xhaketat vijnë nga S deri XL." }] },
    },
    process: null, profileMemory: undefined, business: { name: "Dyqani", timezone: "Europe/Tirane", public_profile: { hours: "9-19" } }, pins: [],
  };
}

beforeEach(() => {
  queries.length = 0; stored.length = 0; ranked.length = 0; user = "u1"; conversation = CONVERSATION; model = "gpt-5.6-luna"; liveFacts = [];
  beforeEachSources();
  clock = new Date().toISOString();
  structured.mockReset(); withModelBudget.mockReset(); recordCapabilityEvents.mockReset();
  withModelBudget.mockImplementation(async (_spec, call: () => Promise<unknown>) => call());
  userDb.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  context = {
    conversation: { id: CONVERSATION, status: "active" }, customer: { linked: true },
    forms: { order: { enabled: true }, booking: { enabled: false, services: [] } },
    orders: [], bookings: [], processes: [], pendingOrder: null,
    contact: { name: { value: "Arta", source: "crm", at: null, others: [] }, phone: null },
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
    expect(stored).toEqual([expect.objectContaining({ business_id: "b1", user_id: "u1", source_id: SOURCE, based_on: "m2", contract: "attention-understanding-2",
      outcome: "action_recommended", action_id: "reply", evidence: "A e keni xhaketën në M?", failure: null })]);
    expect(filter("messages", "business_id")).toEqual(["b1"]);
    // The person's reading, the business's automatic one, then the insert: every query is this business's.
    expect(filter("business_attention_understandings", "business_id")).toEqual(["b1", "b1", undefined]);
    expect(stored[0].context_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(withModelBudget.mock.calls[0][0]).toEqual({ businessId: "b1", scope: "attention.understand", defaultDailyMicroUsd: 200_000 });
    expect(events()).toEqual(["action_recommended"]);
  });

  it("works where the 2B migration is not applied: an owner's reading never writes or filters on origin", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    await understandAttentionItem("s", SOURCE);
    expect(stored[0]).not.toHaveProperty("origin");
    expect(queries.flatMap(q => q.filters).filter(([, column]) => column.includes("origin"))).toEqual([]);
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

  it("reuses this person's reading for the same conversation state without asking the model again", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    await understandAttentionItem("s", SOURCE);
    const again = await understandAttentionItem("s", SOURCE);
    expect(again).toMatchObject({ reused: true, understanding: { action: { id: "reply", href: `/b/s/inbox/${CONVERSATION}` } } });
    expect(structured).toHaveBeenCalledOnce();
    expect(stored).toHaveLength(1);
    expect(events()).toEqual(["action_recommended", "reused"]);
  });

  it("never reuses another person's reading: it was written from what they may see", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    await understandAttentionItem("s", SOURCE);
    user = "u2";
    expect((await understandAttentionItem("s", SOURCE)).reused).toBe(false);
    expect(structured).toHaveBeenCalledTimes(2);
    expect(stored.map(r => r.user_id)).toEqual(["u1", "u2"]);
  });

  it("reads again when the conversation's state, the steps offered, the agent or the model change without a new message", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    await understandAttentionItem("s", SOURCE);
    context = { ...context, orders: [{ id: "o1", orderNumber: 7, status: "confirmed", statusLabel: "Konfirmuar", items: [], createdAt: "2026-12-06T10:00:00Z" }] };
    await understandAttentionItem("s", SOURCE);
    context = { ...context, conversation: { id: CONVERSATION, status: "paused" } };
    await understandAttentionItem("s", SOURCE);
    model = "gpt-5.5";
    await understandAttentionItem("s", SOURCE);
    expect(structured).toHaveBeenCalledTimes(4);
    expect(new Set(stored.map(r => r.context_hash)).size).toBe(4);
  });

  it("gives the reading what the customer agent knows: instructions, policy, profile, knowledge, catalog and the customer's contact", async () => {
    structured.mockResolvedValue({ ok: true, value: { ...recommend, basis: ["knowledge:k1", "instructions"] } });
    const result = await understandAttentionItem("s", SOURCE);
    const input = JSON.parse(structured.mock.calls[0][0].input);
    expect(input.business).toMatchObject({ instructions: { ref: "instructions", text: sources!.agent.instructions }, communication: { ref: "communication" },
      profile: { ref: "profile" }, knowledge: [{ ref: "knowledge:k1", title: "Madhësitë" }], products: [{ ref: "product:p1", name: "Xhaketë lëkure" }] });
    expect(input.thisConversation.customer).toEqual({ name: "Arta" });
    // Ranked by the customer's own lines, as the agent ranks by the message.
    expect(ranked).toEqual(["A e keni xhaketën në M?"]);
    const basis = [{ ref: "knowledge:k1", kind: "knowledge", title: "Madhësitë" }, { ref: "instructions", kind: "instructions", title: "Udhëzimet e Agjentit" }];
    expect(result.understanding).toMatchObject({ outcome: "action_recommended", basis });
    expect(stored[0].basis).toEqual(basis);
    // A reused reading shows the same records.
    expect((await understandAttentionItem("s", SOURCE)).understanding).toMatchObject({ basis });
  });

  it("reads again when instructions, knowledge, catalog, profile, a live value or the customer's contact change", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    const changes: (() => void)[] = [
      () => { sources!.agent = { ...sources!.agent, instructions: "Nuk porosisim më nga furnitori." }; },
      () => { sources!.grounding.knowledge.records = [{ id: "k1", title: "Madhësitë", body: "Vetëm S dhe M." }]; },
      () => { sources!.grounding.products.records = [{ id: "p1", name: "Xhaketë lëkure", price: "7500 ALL" }]; },
      () => { sources!.business = { ...sources!.business!, public_profile: { hours: "10-18" } }; },
      () => { liveFacts = [{ knowledgeId: "k1", status: "current", value: "S-XL", sourceDate: "2026-12-07" }]; },
      () => { context = { ...context, contact: { name: { value: "Arta Hoxha", source: "order", at: null, others: [] }, phone: null } }; },
    ];
    await understandAttentionItem("s", SOURCE);
    for (const change of changes) {
      change();
      expect((await understandAttentionItem("s", SOURCE)).reused).toBe(false);
    }
    expect(structured).toHaveBeenCalledTimes(changes.length + 1);
    // Unchanged, it is reused.
    expect((await understandAttentionItem("s", SOURCE)).reused).toBe(true);
  });

  it("fails as unavailable, before any model or budget, when the business context or its live values cannot be read", async () => {
    sources = null;
    expect((await understandAttentionItem("s", SOURCE)).understanding).toEqual({ outcome: "failed", failure: "unavailable" });
    beforeEachSources();
    liveFacts = null;
    expect((await understandAttentionItem("s", SOURCE)).understanding).toEqual({ outcome: "failed", failure: "unavailable" });
    expect(withModelBudget).not.toHaveBeenCalled();
  });

  it("reads again once the stored reading is older than the time limit, even when nothing it knows of changed", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    clock = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await understandAttentionItem("s", SOURCE);
    clock = new Date().toISOString();
    expect((await understandAttentionItem("s", SOURCE)).reused).toBe(false);
  });

  it("answers an order without a conversation with its own failure, stored without a conversation", async () => {
    conversation = null;
    expect((await understandAttentionItem("s", `order:${CONVERSATION}`)).understanding).toEqual({ outcome: "failed", failure: "no_conversation" });
    expect(stored[0]).toMatchObject({ outcome: "failed", failure: "no_conversation", conversation_id: null, context_hash: null });
    expect(withModelBudget).not.toHaveBeenCalled();
  });

  it("never touches the attention item: a failure writes only its own reading and event", async () => {
    structured.mockResolvedValue({ ok: false, reason: "provider" });
    await understandAttentionItem("s", SOURCE);
    withModelBudget.mockResolvedValueOnce({ ok: false, reason: "budget_exhausted" });
    await understandAttentionItem("s", SOURCE);
    const written = queries.filter(q => q.insert).map(q => q.table);
    expect(written).toEqual(["business_attention_understandings", "business_attention_understandings"]);
    expect(new Set(queries.map(q => q.table))).toEqual(new Set(["businesses", "messages", "business_attention_understandings"]));
  });
});

const { readCase } = await import("./attention-understanding-service");
describe("readCase for an automatic reading (Phase 2B)", () => {
  const claims: { taken: unknown[]; finished: [unknown, boolean][]; answer: boolean } = { taken: [], finished: [], answer: true };
  const automatic = () => readCase({ db: service as never, businessId: "b1", slug: "s", sourceId: SOURCE, conversationId: CONVERSATION, flaggedOrderId: null,
    origin: "automatic", userId: null, allowed: async actions => actions, budget: { scope: "attention.auto", defaultDailyMicroUsd: 50_000 },
    claim: { take: async key => { claims.taken.push(key); return claims.answer; }, finish: async (key, final) => { claims.finished.push([key, final]); } } });
  beforeEach(() => { claims.taken.length = 0; claims.finished.length = 0; claims.answer = true; });

  it("stores a reading without a person, under its own capability and budget scope, and settles its claim for good", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    const result = await automatic();
    expect(result).toMatchObject({ origin: "automatic", reused: false, understanding: { outcome: "action_recommended" } });
    expect(stored).toEqual([expect.objectContaining({ user_id: null, origin: "automatic", based_on: "m2" })]);
    expect(withModelBudget.mock.calls[0][0]).toMatchObject({ businessId: "b1", scope: "attention.auto" });
    expect(recordCapabilityEvents.mock.calls[0][0][0]).toMatchObject({ capability: "assistant.attention_auto_reading", point: "action_recommended" });
    expect(claims.taken).toEqual([expect.objectContaining({ sourceId: SOURCE, basedOn: "m2", contract: "attention-understanding-2" })]);
    expect(claims.finished.map(([, final]) => final)).toEqual([true]);
  });

  it("reads nothing, stores nothing and asks no model when another run holds the claim", async () => {
    claims.answer = false;
    expect(await automatic()).toEqual({ skipped: "claimed" });
    expect(structured).not.toHaveBeenCalled();
    expect(withModelBudget).not.toHaveBeenCalled();
    expect(stored).toEqual([]);
  });

  it("leaves a passing failure open for one retry, and closes one that a retry cannot change", async () => {
    withModelBudget.mockResolvedValueOnce({ ok: false, reason: "budget_unavailable" });
    await automatic();
    structured.mockResolvedValue({ ok: true, value: { ...recommend, action: "no_such_step" } });
    await automatic();
    expect(claims.finished.map(([, final]) => final)).toEqual([false, true]);
    expect(stored.map(row => row.failure)).toEqual(["budget_unavailable", "invalid_reading"]);
  });

  it("does not read a conversation without messages: there is no newest message to key the reading by", async () => {
    handle = query => query.table === "messages" ? { data: [], error: null } : database()(query);
    expect(await automatic()).toEqual({ skipped: "no_message" });
    expect(claims.taken).toEqual([]);
    expect(stored).toEqual([]);
  });

  it("gives the owner the automatic reading of the same conversation state instead of reading again", async () => {
    structured.mockResolvedValue({ ok: true, value: recommend });
    await automatic();
    const owner = await understandAttentionItem("s", SOURCE);
    expect(owner).toMatchObject({ reused: true, origin: "automatic" });
    expect(structured).toHaveBeenCalledTimes(1);
  });
});
