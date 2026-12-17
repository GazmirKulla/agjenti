import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P0-3 (docs/research/business-assistant-intelligence-correctness-and-context-2026-12-17.md §13.1, §19): when the planner
 * gives up after reading, the owner gets the readings already collected, marked as partial; R5 of the research replays
 * made permanent. The REAL planner (planRequest: runSearch, repairs, the attempt loop, finish) and the REAL persistence
 * (persistedTurn) run with a scripted model and a synthetic business. No model, database or network.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "00000000-0000-4000-8000-0000000000c1", REQUEST = "00000000-0000-4000-8000-0000000000a1";
const m = vi.hoisted(() => ({ model: vi.fn(), events: vi.fn(), writes: [] as string[], stored: [] as { operation: string; payload: Record<string, unknown> }[],
  tables: {} as Record<string, unknown>, analytics: {} as Record<string, unknown>, analyticsAsked: [] as string[], logs: [] as string[] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: unknown) => void m.events(events) }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike", "eq"]) chain[name] = () => chain;
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const rows = () => m.tables[table] ?? null;
    chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(rows()) ? (rows() as unknown[])[0] ?? null : rows(), error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows() ?? [], error: null, count: Array.isArray(rows()) ? (rows() as unknown[]).length : 0 }).then(resolve);
    return chain;
  },
  rpc: (name: string, args: { p_metric?: string; p_operation?: string; p_payload?: Record<string, unknown> }) => {
    if (name === "allowed_business_modules") return Promise.resolve({ data: null, error: null });
    if (name === "assistant_analytics") return { abortSignal: () => { m.analyticsAsked.push(String(args.p_metric)); return Promise.resolve(args.p_metric && m.analytics[args.p_metric]
      ? { data: m.analytics[args.p_metric], error: null } : { data: null, error: { message: "analytics_unknown_metric" } }); } };
    // The conversation store (persistence.ts writeConversation): what the turn stored, nothing else is written.
    if (name === "write_assistant_conversation") { m.stored.push({ operation: String(args.p_operation), payload: args.p_payload ?? {} }); return Promise.resolve({ data: { revision: 2 }, error: null }); }
    m.writes.push(`rpc.${name}`);
    return Promise.resolve({ data: null, error: null });
  },
}) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ from: (table: string) => {
  const result = () => ({ error: null, data: table === "assistant_conversations" ? { revision: 2, plan_revision: 0, title_generated: true } : null });
  const q = { select: () => q, eq: () => q, lt: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => result(), then: (ok: (v: unknown) => void) => Promise.resolve(table === "assistant_messages" ? { error: null, data: [] } : result()).then(ok) };
  return q;
} }) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async () => ({ userId: ME, business: { id: BUSINESS, name: "Biznesi", catalog_source: "internal" } }),
  configurationActor: async () => { throw new Error("not in this test"); },
}));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => null }));

import { PARTIAL_FROM_READINGS, planRequest } from "./service";
import { persistedTurn } from "./persistence";
import { storableBlocks } from "./blocks";
import type { Access } from "./ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const access = (): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge", "products"], catalogSource: "internal", session: { slug: "biz", request } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const analytics = (args: Record<string, string>) => proposal({ action: "search", changes: [{ field: "kind", value: "analytics" }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const rpc = (n: number, money = false) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-17T01:20:00Z", generatedAt: "2026-12-17T01:20:00Z",
  totals: money ? [{ currency: "ALL", n, total: n, value: 147850 }, { currency: "EUR", n: 2, total: 2, value: 363 }] : [{ currency: null, n, total: n, value: n }],
  previous: null, pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null });
/** A search the analytics contract refuses (orders.* do not group by product): a model contract repair. */
const refused = (metric: string) => analytics({ metric, period: "this_month", group_by: "product" });
const read = (metric: string) => analytics({ metric, period: "this_month" });
const unknownOperation = proposal({ action: "operation", changes: [{ field: "key", value: "not.registered" }, { field: "input", value: "{}" }] });
const TEXT = "Bëj një analizë të plotë të porosive dhe produkteve këtë muaj.";

type Line = { answered: boolean | null; failure?: string; failureKind?: string | null; recovered?: string; modelStarted: number };
async function plan(script: unknown[], text = TEXT) {
  const spy = vi.spyOn(console, "info").mockImplementation((tag: unknown, body: unknown) => { if (tag === "[assistant.planning]") m.logs.push(String(body)); });
  for (const step of script) m.model.mockResolvedValueOnce(step);
  try {
    const result = await planRequest(access(), text, []).catch((error: unknown) => error as Error);
    return { result, line: JSON.parse(m.logs.pop() ?? "{}") as Line, calls: m.model.mock.calls.length };
  } finally { spy.mockRestore(); }
}
const planningEvents = () => m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.planning") as { point: string; reason?: string; ref?: string }[];
const titles = (blocks: unknown) => ((blocks ?? []) as { title?: string; type: string }[]).map(b => b.title ?? b.type);

beforeEach(() => {
  vi.clearAllMocks(); m.model.mockReset(); m.writes = []; m.stored = []; m.analyticsAsked = []; m.logs = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: true,
    attention_understanding: true, proactive_actions: true, learning_reflection: true } };
  m.analytics = { "orders.count": rpc(59), "orders.value": rpc(59, true) };
});

describe("P0-3: a planner that gives up after reading answers with what was read, as partial", () => {
  it("one read, then three contract refusals: the reading is the reply, not a refusal (4 calls, no fifth)", async () => {
    const { result, line, calls } = await plan([read("orders.value"), refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    expect(calls).toBe(4);
    expect(result).not.toBeInstanceOf(Error);
    const reply = result as { message: string; blocks?: unknown[]; token?: string; preview?: unknown };
    // The fixed text first, then the text form of the blocks (history and copy): each currency's server value and the sources.
    expect(reply.message.startsWith(`${PARTIAL_FROM_READINGS}\n\n`)).toBe(true);
    expect(reply.message).toMatch(/147\s850\sALL/);
    expect(reply.message).toMatch(/363\sEUR/);
    // The server's own values of the reading (each currency apart), never a total across currencies.
    expect(titles(reply.blocks)).toContain("Vlerat sipas monedhës");
    // Nothing to confirm: a partial answer is never a proposal.
    expect(reply.token).toBeUndefined();
    expect(reply.preview).toBeUndefined();
    // Not answered; the original planner failure is kept beside the recovery.
    expect(line).toMatchObject({ answered: false, failure: "unsupported_search", failureKind: "model_contract", recovered: "partial_from_readings" });
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "partial_from_readings", reason: "unsupported_search", ref: "reads:1:calls:4:repairs:2" })]);
    expect(m.analyticsAsked).toEqual(["orders.value"]);
    expect(m.writes).toEqual([]);
  });

  it("a broken answer on the fifth call (third repair): the readings are the reply; the failure is the broken limit", async () => {
    const { result, line, calls } = await plan([read("orders.count"), read("orders.value"), refused("orders.value"),
      refused("orders.count"), proposal({ action: "clarify", id: "not-a-uuid", message: "59 porosi" })]);
    expect(calls).toBe(5);
    expect((result as { message: string }).message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect(line).toMatchObject({ answered: false, failure: "invalid_proposal:id_not_uuid:id", failureKind: "model_contract", recovered: "partial_from_readings" });
  });

  it("attempts run out with repairs left: the readings replace the generic 'could not determine' text; the cause is attempts_exhausted", async () => {
    const { result, line, calls } = await plan([read("orders.count"), read("orders.value"), analytics({ metric: "orders.count", period: "last_month" }),
      refused("orders.value"), refused("orders.count")]);
    expect(calls).toBe(5);
    expect((result as { message: string }).message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect(line).toMatchObject({ answered: false, failure: "attempts_exhausted", failureKind: "model_contract", recovered: "partial_from_readings" });
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "partial_from_readings", reason: "attempts_exhausted" })]);
  });

  it("no model call is added: the loop stays the only caller and never exceeds five", async () => {
    m.model.mockResolvedValue(refused("orders.value"));
    const { calls } = await plan([read("orders.count")]);
    expect(calls).toBeLessThanOrEqual(5);
    expect(m.analyticsAsked).toEqual(["orders.count"]);
  });

  it("nothing read: the refusal stands as before (3 calls, thrown, gave_up)", async () => {
    const { result, line, calls } = await plan([refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    expect(calls).toBe(3);
    expect(result).toBeInstanceOf(Error);
    expect(line).toMatchObject({ answered: null, failure: "unsupported_search" });
    expect(line.recovered).toBeUndefined();
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "unsupported_search" })]);
  });

  it("after a proposal that could change data, readings are never turned into an answer", async () => {
    const { result, line } = await plan([read("orders.count"), unknownOperation, unknownOperation, unknownOperation], "Ndrysho çmimin e Puzzle A në 900.");
    expect(result).toBeInstanceOf(Error);
    expect(line.recovered).toBeUndefined();
    expect(m.writes).toEqual([]);
  });

  it("a provider failure after reading is not recovered: only the model's contract failures are", async () => {
    m.model.mockResolvedValueOnce(read("orders.count")).mockRejectedValueOnce(Object.assign(new Error("Service Unavailable"), { status: 503 }));
    const { result, line } = await plan([]);
    expect(result).toBeInstanceOf(Error);
    expect(line).toMatchObject({ answered: null, failureKind: "provider" });
    expect(line.recovered).toBeUndefined();
  });
});

describe("P0-3 through the persistence path: the partial reply is stored as shown, as a finished turn", () => {
  const body = { conversationId: CONVERSATION, requestId: REQUEST, revision: 1 };
  const turn = (script: unknown[], text = TEXT) => {
    for (const step of script) m.model.mockResolvedValueOnce(step);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    return persistedTurn(access(), body, { mode: "plan", content: text, readsUntilMarked: true }, () => planRequest(access(), text, []));
  };

  it("stores the fixed text and exactly the blocks the owner is shown (history = screen)", async () => {
    const result = await turn([read("orders.value"), refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    expect(result.message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    const finish = m.stored.find(s => s.operation === "finish");
    expect(m.stored.some(s => s.operation === "fail")).toBe(false);
    expect(finish?.payload.content).toBe(result.message);
    expect(finish?.payload.blocks).toEqual(storableBlocks((result as { blocks?: unknown[] }).blocks as Parameters<typeof storableBlocks>[0], BUSINESS));
    expect((finish?.payload.blocks as unknown[]).length).toBeGreaterThan(0);
  });

  it("a failure after a possible change stays an uncertain interruption, never a partial answer", async () => {
    const error = await turn([read("orders.count"), unknownOperation, unknownOperation, unknownOperation], "Ndrysho çmimin e Puzzle A në 900.").catch(e => e);
    expect(error).toBeInstanceOf(Error);
    const fail = m.stored.find(s => s.operation === "fail");
    expect(fail?.payload.content).toBe("Kërkesa u ndërpre ose rezultati nuk u konfirmua. Kontrollo gjendjen përpara riprovimit.");
    expect(m.stored.some(s => s.operation === "finish")).toBe(false);
  });
});

describe("P0-3 · single values in the partial reply (existing metrics block, no surface)", () => {
  type Block = { type: string; title?: string; note?: string; items?: { label: string; value: number | null; note?: string; href?: string }[] };
  const blocksOf = (result: unknown) => ((result as { blocks?: Block[] }).blocks ?? []);
  it("a count read before the planner gave up: its value is shown under 'Vlerat e lexuara', said to be readings, not an answer", async () => {
    const { result, line } = await plan([read("orders.count"), refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    const blocks = blocksOf(result);
    expect(blocks.some(b => b.type === "surface")).toBe(false);
    const values = blocks.find(b => b.title === "Vlerat e lexuara")!;
    expect(values.items).toEqual([expect.objectContaining({ value: 59 })]);
    expect(values.note).toContain("jo përgjigje e plotë");
    // Sources kept, the reply still marked partial and not answered.
    expect(blocks.some(b => b.title?.startsWith("Burimet"))).toBe(true);
    expect((result as { message: string }).message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect((result as { message: string }).message).toContain("59");
    expect(line).toMatchObject({ answered: false, recovered: "partial_from_readings" });
  });

  it("a count and a value in two currencies: one block, each currency apart, never summed, then the count", async () => {
    const { result } = await plan([read("orders.count"), read("orders.value"), refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    const values = blocksOf(result).find(b => b.title === "Vlerat e lexuara")!;
    expect(values.items!.map(i => i.label.split(" · ").at(-1))).toEqual(expect.arrayContaining(["ALL", "EUR"]));
    expect(values.items!.some(i => i.value === 59)).toBe(true);
    expect(values.note).toContain("Monedhat mbahen veç dhe nuk mblidhen.");
    const text = (result as { message: string }).message;
    expect(text).toMatch(/147\s850\sALL/);
    expect(text).toMatch(/363\sEUR/);
    expect(text).not.toMatch(/148\s?213/); // 147,850 + 363: never added
    expect(blocksOf(result).filter(b => b.title === "Vlerat sipas monedhës")).toHaveLength(0);
  });

  it("an incomplete reading's value is marked on its own item; the answer's incompleteness stays in the block note", async () => {
    m.analytics["orders.count"] = { ...rpc(59), gaps: { ordersWithoutValue: 2 } };
    const { result } = await plan([read("orders.count"), refused("orders.value"), refused("orders.count"), refused("orders.value")]);
    const values = blocksOf(result).find(b => b.title === "Vlerat e lexuara")!;
    expect(values.items![0].note).toContain("Nga të dhëna të paplota");
    expect(values.note).toContain("jo përgjigje e plotë");
  });
});
