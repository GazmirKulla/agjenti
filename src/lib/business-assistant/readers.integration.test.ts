import { beforeEach, expect, it, vi } from "vitest";

/**
 * Step 1a, the whole planner path: a scripted model output goes through readProposal, the reader's own argument
 * contract, the reader registry, authorization, the read, the evidence the next model call receives, and the final
 * reply with its sources. Only the model, the database rows and the panel services under the readers are stand-ins;
 * readProposal, runSearch, readers.ts and citations.ts are the real code.
 *
 * Authorization stand-ins follow the real contracts proven in readers.authorization.test.ts: ownerAccess and
 * operationActor resolve for any member (owner or staff) of the business the route authorized, and refuse otherwise.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const ORDER = "44444444-4444-4444-8444-444444444444", CONVERSATION = "55555555-5555-4555-8555-555555555555", ACTION = "66666666-6666-4666-8666-666666666666";
const m = vi.hoisted(() => ({
  model: vi.fn(),
  /** The signed-in person's role in BUSINESS, or null when the membership was removed. */
  role: "owner" as "owner" | "staff" | null,
  calls: [] as [string, string, unknown[]][],
  writes: [] as string[],
  tables: {} as Record<string, unknown>,
  loadAttention: vi.fn(), loadFindings: vi.fn(), loadLearning: vi.fn(), readShipment: vi.fn(),
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"])
      chain[name] = (...args: unknown[]) => { m.calls.push([table, name, args]); return chain; };
    chain.eq = (key: string, value: unknown) => { m.calls.push([table, "eq", [key, value]]); filters.push([key, value]); return chain; };
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const rows = () => {
      const data = m.tables[table];
      if (!Array.isArray(data)) return data ?? null;
      return data.filter(row => filters.every(([k, v]) => !(k in (row as object)) || (row as Record<string, unknown>)[k] === v));
    };
    chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(rows()) ? (rows() as unknown[])[0] ?? null : rows(), error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows() ?? [], error: null }).then(resolve);
    return chain;
  },
  // Only the module list is read by RPC on this path; any other function is refused as a possible write.
  rpc: (name: string) => name === "allowed_business_modules" ? Promise.resolve({ data: null, error: null }) : (m.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    if (businessId !== BUSINESS || !m.role) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Zana", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));
vi.mock("./proactive-actions-service", async original => ({
  ...await original<typeof import("./proactive-actions-service")>(),
  ownerAccess: async (slug: string) => {
    if (slug !== "zana" || !m.role) throw Object.assign(new Error("Briefing unavailable"), { status: 403 });
    return { userId: ME, businessId: BUSINESS, name: "Zana" };
  },
  actionsEnabled: async () => true,
}));
vi.mock("./attention", () => ({ loadAttention: m.loadAttention }));
vi.mock("./attention-findings-service", () => ({ loadFindings: m.loadFindings }));
vi.mock("./learning-service", () => ({ loadLearning: m.loadLearning }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: m.readShipment }));

import { planRequest } from "./service";
import type { Access } from "./ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (over: Partial<Access> = {}): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal",
  session: { slug: "zana", request }, ...over });
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => reply({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const answer = (message: string) => reply({ action: "clarify", changes: [], message });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
/** The scripted turn: one search, then an answer; returns the result and what the second model call read. */
async function turn(kind: string, args: Record<string, string>, message = "ok", who = access()) {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search(kind, args)).mockResolvedValueOnce(answer(message)).mockResolvedValueOnce(answer(message));
  const result = await planRequest(who, "pyetje", []);
  return { result, data: inputOf(1).data as Record<string, unknown> };
}

const finding = { id: "f1", level: "pattern", statement: "Klientët pyesin për kohën e dorëzimit.", safety: false, hypothesis: null, recommendation: null, records: null,
  evidence: [{ conversationId: CONVERSATION, at: "2026-12-09T10:00:00Z", quote: "Kur vjen porosia?" }],
  support: { customers: 4, of: 30, contradicting: 1, unrelated: 0, allRuns: 2, timesObserved: 2 }, window: { from: "2026-12-01", to: "2026-12-08", coverage: 1 },
  newestSupportAt: "2026-12-09T10:00:00Z", firstSeenAt: "2026-12-02T10:00:00Z", status: "observed", feedback: null };
const learning = { enabled: true, proposals: true, consolidation: null, operations: { "knowledge.save": "Ruaj njohurinë" },
  experience: { version: 1, hash: "h", facts: [{ ref: "x1", subject: "operation:knowledge.save", label: "worked", counts: { executed: 1, improved: 1 }, evidence: [`action:${ACTION}`] }] },
  lastRun: { week: "2026-12-07", status: "completed", failure: null, notes: 1, finishedAt: "2026-12-08T00:00:00Z" },
  notes: [{ id: "n1", kind: "lesson", statement: "Afatet e dorëzimit ulin pyetjet.", evidence: ["x1"], uncertainty: null, change: null, state: "accepted", actionId: null, createdAt: "2026-12-08T00:00:00Z" }] };

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset();
  m.role = "owner"; m.calls = []; m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = {
    businesses: { product_fields: [], attention_understanding: true, proactive_actions: true },
    orders: [{ business_id: BUSINESS, id: ORDER, order_number: 1060, status: "submitted", total_amount: 2200, currency: "ALL", created_at: "2026-12-10T09:00:00Z", updated_at: null,
      conversation_id: CONVERSATION, external_system: null, external_order_id: null, external_status: null, external_status_label: null, external_status_at: null, external_removed_at: null,
      fulfillment: null, payment: null, order_items: [{ quantity: 1, position: 0, products: { name: "Foto në Puzzle" } }] }],
    order_changes: [],
    business_attention_understandings: [{ id: "u1", source_id: "s1", conversation_id: CONVERSATION, origin: "auto", outcome: "insufficient_evidence", action_id: null, action_label: null,
      action_href: null, reason: "Mungon afati.", evidence: "Kur vjen?", need: null, missing: "Afati i dorëzimit", basis: [], based_on: null, created_at: new Date().toISOString() }],
    business_proposed_actions: [{ business_id: BUSINESS, id: ACTION, source_kind: "finding", operation: "knowledge.save", state: "executed", rationale: "Mungonte afati.",
      created_at: new Date(Date.now() - 864e5 * 10).toISOString(), decided_at: null, executed_at: new Date(Date.now() - 864e5 * 9).toISOString(), expires_at: null }],
    business_action_outcomes: [{ action_id: ACTION, execution: "confirmed", effect: "persisted", situation: "resolved", verdict: "improved", sufficient: true, coverage: null, reasons: [], evaluated_at: "2026-12-09T00:00:00Z" }],
  };
  m.loadAttention.mockResolvedValue({ items: [{ id: "a1", kind: "unanswered_customer", title: "Klient pa përgjigje", detail: "Pret përgjigje.", href: "/b/zana/inbox/x", action: "Hap",
    evidence: { objectId: "x", since: "2026-12-10T08:00:00Z" } }], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: true, canRate: true, latestRun: { status: "completed", finishedAt: "2026-12-08T00:00:00Z", window: {}, customers: 30 }, findings: [finding] });
  m.loadLearning.mockResolvedValue(learning);
  m.readShipment.mockResolvedValue(null);
});

// Every registered reader, with the arguments its contract defines, reaches the read through the real planner path.
it.each([
  ["follow_up", {}, "read"],
  ["discovery", { status: "observed" }, "read"],
  ["understanding", { conversation_id: CONVERSATION }, "read"],
  ["action_outcome", { state: "executed" }, "read"],
  ["experience", {}, "read"],
  ["lesson", { state: "accepted" }, "read"],
  ["order_detail", { order_number: "1060" }, "read"],
  ["order_detail", { order_id: ORDER }, "read"],
])("a %s search with its contract's arguments reaches the reader and its evidence reaches the model", async (kind, args, status) => {
  const { data } = await turn(kind, args);
  expect(data.proposalRepair).toBeUndefined();
  expect(data.searchResult).toMatchObject({ kind, status });
  expect(m.writes).toEqual([]);
});

it("passes the reader's arguments to the read itself: one order by number, one conversation's readings, one state", async () => {
  await turn("order_detail", { order_number: "1060" });
  expect(m.calls).toContainEqual(["orders", "eq", ["order_number", 1060]]);
  await turn("understanding", { conversation_id: CONVERSATION });
  expect(m.calls).toContainEqual(["business_attention_understandings", "eq", ["conversation_id", CONVERSATION]]);
  await turn("action_outcome", { state: "executed" });
  expect(m.calls).toContainEqual(["business_proposed_actions", "eq", ["state", "executed"]]);
});

it.each([
  ["an argument outside the reader's contract", "order_detail", { order_number: "1060", business_id: OTHER }],
  ["a tenant override", "discovery", { business_id: OTHER }],
  ["an authorization override", "follow_up", { user_id: OTHER }],
  ["SQL in a number", "order_detail", { order_number: "1060; drop table orders" }],
  ["SQL in an id", "understanding", { conversation_id: "x' or '1'='1" }],
  ["a value outside the enum", "lesson", { state: "deleted" }],
  ["both identifiers of one order", "order_detail", { order_number: "1060", order_id: ORDER }],
  ["another reader's argument", "lesson", { order_number: "1060" }],
  ["a reader argument on an operational search", "order", { order_number: "1060" }],
])("refuses %s before anything is read, and tells the model why", async (_label, kind, args) => {
  const { data } = await turn(kind, args);
  expect(data.proposalRepair).toMatchObject({ diagnostic: expect.stringMatching(/invalid_search|unsupported_search/) });
  expect(m.loadAttention).not.toHaveBeenCalled();
  expect(m.loadFindings).not.toHaveBeenCalled();
  expect(m.loadLearning).not.toHaveBeenCalled();
  expect(m.calls.filter(([table]) => ["orders", "business_attention_understandings", "business_proposed_actions"].includes(table))).toEqual([]);
});

it("refuses an unregistered search kind as before Step 1a, reading nothing", async () => {
  m.model.mockResolvedValue(search("secrets", {}));
  await expect(planRequest(access(), "pyetje", [])).rejects.toThrow();
  expect(m.loadAttention).not.toHaveBeenCalled();
  expect(m.calls.filter(([table]) => ["orders", "business_attention_understandings", "business_proposed_actions"].includes(table))).toEqual([]);
});

it("keeps operational searches as they were: their own fields pass, a reader's do not", async () => {
  const { data } = await turn("order", { query: "*", status: "submitted" });
  expect(data.proposalRepair).toBeUndefined();
  expect(data.searchResult).toMatchObject({ kind: "order" });
});

it("reads nothing from a section hidden in the workspace", async () => {
  const { data } = await turn("order_detail", { order_number: "1060" }, "ok", access({ modules: ["inbox"] }));
  expect(data.searchResult).toMatchObject({ kind: "order_detail", status: "module_off" });
  expect(m.calls.filter(([table]) => table === "orders")).toEqual([]);
});

it("finds no order of another business by its id", async () => {
  m.tables.orders = [{ ...(m.tables.orders as object[])[0], business_id: OTHER }];
  const { data } = await turn("order_detail", { order_id: ORDER });
  expect(data.searchResult).toMatchObject({ status: "not_found" });
  expect(m.calls).toContainEqual(["orders", "eq", ["business_id", BUSINESS]]);
});

it("refuses a person whose membership was removed, and lets staff read what the panel shows them", async () => {
  m.role = null;
  expect((await turn("order_detail", { order_number: "1060" })).data.searchResult).toMatchObject({ status: "denied" });
  expect((await turn("discovery", {})).data.searchResult).toMatchObject({ status: "denied" });
  m.role = "staff";
  expect((await turn("order_detail", { order_number: "1060" })).data.searchResult).toMatchObject({ status: "read" });
  expect((await turn("lesson", { state: "accepted" })).data.searchResult).toMatchObject({ status: "read" });
});

it("ends with a reply whose cited records are listed as sources the owner can open", async () => {
  const { data } = await turn("order_detail", { order_number: "1060" });
  const marker = JSON.stringify(data.searchResult).match(/"cite":"(c\d+)"/)![1];
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search("order_detail", { order_number: "1060" })).mockResolvedValueOnce(answer(`Porosia ka 1 Foto në Puzzle [${marker}].`));
  const { message, blocks } = await planRequest(access(), "çfarë ka porosia 1060?", []);
  expect(message).toContain("[1]");
  expect(blocks).toContainEqual(expect.objectContaining({ type: "metrics", items: [expect.objectContaining({ href: `/b/zana/orders?order=${ORDER}` })] }));
});

it("puts a customer's exact words in the reply only through the server's quote, whatever the model typed around it", async () => {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search("discovery", {})).mockResolvedValueOnce(answer("Klientët pyesin për dorëzimin [c1]; një shkroi [q1]. Një tjetër [q9]."));
  const { message, blocks } = await planRequest(access(), "çfarë pyesin klientët?", []);
  expect(message).toContain("“Kur vjen porosia?”");
  expect(message).not.toContain("[q");
  expect(blocks).toContainEqual(expect.objectContaining({ type: "metrics", title: "Burimet" }));
});

it("tells the model the reader's own contract when an argument is outside it, so the next proposal can read", async () => {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search("lesson", { status: "accepted" })).mockResolvedValueOnce(search("lesson", { state: "accepted" })).mockResolvedValueOnce(answer("ok"));
  await planRequest(access(), "pyetje", []);
  const repair = inputOf(1).data.proposalRepair;
  expect(repair.diagnostic).toMatch(/^unsupported_search: A lesson search takes .*"state"/);
  expect(repair.diagnostic).toContain("status");
  expect(inputOf(2).data.searchResult).toMatchObject({ kind: "lesson", status: "read" });
});

it("names the metrics that support a grouping when the chosen metric does not", async () => {
  const { readerArgs } = await import("./readers");
  const refused = readerArgs("analytics", { kind: "analytics", metric: "customers.ordering", period: "this_month", group_by: "customer" });
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.reason).toMatch(/metrics that group by customer: orders\.count\|orders\.value/);
});
