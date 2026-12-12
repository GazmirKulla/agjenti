import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dataset } from "@/lib/presentation/protocol";

/**
 * Step 1b through the whole planner path: a scripted model output goes through readProposal, the analytics argument
 * contract, the reader registry, authorization, the executor, the evidence the next model call receives, and the reply
 * with its source. Only the model, the database rows and the assistant_analytics function's result are stand-ins (its
 * SQL is proven by supabase/tests/assistant_analytics.sql); readProposal, runSearch, readers.ts, the period resolver,
 * the executor and the result builder are the real code.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const P1 = "44444444-4444-4444-8444-444444444444", P2 = "55555555-5555-4555-8555-555555555555", P3 = "66666666-6666-4666-8666-666666666666";
const m = vi.hoisted(() => ({
  model: vi.fn(),
  role: "owner" as "owner" | "staff" | null,
  /** Membership removed between the authorization and the end of the read. */
  revokeAfterRead: false,
  actorCalls: 0,
  rpcCalls: [] as Record<string, unknown>[],
  rpcResult: vi.fn(),
  writes: [] as string[],
  business: {} as Record<string, unknown> | null,
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"]) chain[name] = () => chain;
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const data = table === "businesses" ? m.business : null;
    chain.maybeSingle = () => Promise.resolve({ data, error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: data ?? [], error: null }).then(resolve);
    return chain;
  },
  rpc: (name: string, params: Record<string, unknown>) => {
    if (name === "allowed_business_modules") return Promise.resolve({ data: null, error: null });
    if (name !== "assistant_analytics") { m.writes.push(`rpc.${name}`); return Promise.resolve({ data: null, error: null }); }
    m.rpcCalls.push(params);
    const result = Promise.resolve(m.rpcResult(params));
    return { abortSignal: () => result, then: result.then.bind(result) };
  },
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    m.actorCalls++;
    if (businessId !== BUSINESS || !m.role || (m.revokeAfterRead && m.actorCalls > 1)) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Zana", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));

import { planRequest } from "../service";
import { parseBlocks, storableBlocks } from "../blocks";
import { newReaderTurn, runReader } from "../readers";
import type { Access } from "../ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (over: Partial<Access> = {}): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge", "reports"], catalogSource: "internal",
  session: { slug: "zana", request }, ...over });
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (args: Record<string, string>, kind = "analytics") => reply({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const answer = (message: string) => reply({ action: "clarify", changes: [], message });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
async function turn(args: Record<string, string>, message = "ok", who = access()) {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search(args)).mockResolvedValueOnce(answer(message)).mockResolvedValueOnce(answer(message));
  const result = await planRequest(who, "pyetje", []);
  return { result, data: inputOf(1).data as Record<string, unknown> };
}
const factOf = (data: Record<string, unknown>) => (data.searchResult as { facts?: { values: Record<string, unknown>; cite?: string }[] }).facts?.[0];

/** The function's result shape (as supabase/tests/assistant_analytics.sql proves it), for one period. */
const rpc = (over: Record<string, unknown> = {}) => ({ data: { timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00+00:00", countedUntil: "2026-12-07T00:00:00+01:00",
  generatedAt: "2026-12-11T10:00:00+00:00", totals: [{ currency: null, n: 5, total: 5, value: 5 }], pending: [], excluded: { draft: 0, failed: 0 }, gaps: {}, groups: null, groupCounts: null, ...over }, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset();
  m.role = "owner"; m.revokeAfterRead = false; m.actorCalls = 0; m.rpcCalls = []; m.writes = [];
  m.business = { timezone: "Europe/Tirane", assistant_analytics: true, product_fields: [] };
  m.rpcResult.mockImplementation(() => rpc());
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  // Friday 11 December 2026, 14:30 in Tirane: every relative period below resolves the same on any day the test runs.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-11T13:30:00Z"));
});
afterEach(() => { vi.useRealTimers(); });

describe("the analytics reader in the planner loop", () => {
  it("is offered with its metrics, each with meaning, groupings and filters; the unrecorded ones are marked", async () => {
    await turn({ metric: "orders.count", period: "last_week" });
    const catalog = (inputOf(0).readers as { kind: string; metrics?: Record<string, Record<string, unknown>> }[]).find(r => r.kind === "analytics")!;
    expect(catalog.metrics!["orders.count"]).toMatchObject({ unit: "count", groupBy: expect.arrayContaining(["day", "status", "customer"]) });
    expect(catalog.metrics!["payments.collected"]).toMatchObject({ unavailable: "not_recorded" });
    expect(catalog.metrics!["revenue.realized"]).toMatchObject({ unavailable: "not_recorded" });
    expect(catalog.metrics!["bookings.created"]).toMatchObject({ off: "module_off" });
  });

  it("runs the query for the route's business in its time zone and gives the model exact values with a source", async () => {
    const { data } = await turn({ metric: "orders.count", period: "last_week" });
    expect(m.rpcCalls).toHaveLength(1);
    expect(m.rpcCalls[0]).toMatchObject({ p_business: BUSINESS, p_metric: "orders.count", p_timezone: "Europe/Tirane", p_group: null, p_filters: {}, p_sort: null, p_limit: 10 });
    // A whole ISO week, half-open at local midnights.
    expect(Date.parse(m.rpcCalls[0].p_to as string) - Date.parse(m.rpcCalls[0].p_from as string)).toBe(7 * 86_400_000);
    expect(data.searchResult).toMatchObject({ kind: "analytics", status: "read", complete: true });
    expect(factOf(data)).toMatchObject({ values: { metric: "orders.count", total: 5, period: { kind: "last_week", timezone: "Europe/Tirane" } }, cite: "c1" });
    // Presentation datasets stay on the server: never in the model's input.
    expect(JSON.stringify(data)).not.toContain("\"datasets\"");
    expect(m.writes).toEqual([]);
  });

  it("ends with a reply whose number is cited to the calculation", async () => {
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "last_week" })).mockResolvedValueOnce(answer("Javën e kaluar pate 5 porosi [c1]."));
    const { message, blocks } = await planRequest(access(), "sa porosi pata javën e kaluar?", []);
    expect(message).toContain("[1]");
    expect(blocks).toContainEqual(expect.objectContaining({ type: "metrics", items: [expect.objectContaining({ href: "/b/zana/reports" })] }));
  });

  it("compares with the period before: two reads, exact difference and percentage, the comparison named", async () => {
    m.rpcResult.mockImplementation((p: Record<string, unknown>) => rpc({ totals: [{ currency: null, n: 0, total: 0, value: Date.parse(p.p_from as string) > Date.parse("2026-11-15T00:00:00Z") ? 7 : 4 }] }));
    const { data } = await turn({ metric: "orders.count", period: "this_month", compare: "previous_elapsed" });
    expect(m.rpcCalls).toHaveLength(2);
    expect(factOf(data)!.values.previous).toMatchObject({ comparison: "previous_elapsed", total: 4, change: { absolute: 3, percent: 75 } });
  });

  it("keeps currencies apart and never adds them", async () => {
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: "ALL", n: 3, total: 4000, value: 4000 }, { currency: "EUR", n: 1, total: 50, value: 50 }], gaps: { ordersWithoutValue: 1 } }));
    const { data, result } = await turn({ metric: "orders.value", period: "this_month" });
    expect(factOf(data)!.values).toMatchObject({ total: [{ currency: "ALL", value: 4000, records: 3 }, { currency: "EUR", value: 50, records: 1 }], gaps: { ordersWithoutValue: 1 } });
    expect(data.searchResult).toMatchObject({ complete: false });
    void result;
  });

  it("ranks products with ties and says when the cut falls inside a tie; records name catalog ids only", async () => {
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: null, n: 6, total: 9, value: 9 }], groupCounts: { "": 4 },
      groups: [{ key: P1, label: "Puzzle", currency: null, n: 2, total: 3, value: 3 }, { key: "unlinked", label: null, currency: null, n: 1, total: 3, value: 3 },
        { key: P3, label: "Kuti", currency: null, n: 2, total: 2, value: 2 }] }));
    const { data } = await turn({ metric: "items.units", period: "this_month", group_by: "product", sort: "value_desc", limit: "2" });
    const line = (factOf(data)!.values.groups as { lines: Record<string, unknown>[] }).lines[0];
    expect(line).toMatchObject({ shown: 2, of: 4, rows: [{ rank: 1, label: "Puzzle", value: 3, share: 33.3 }, { rank: 1, label: "Produkt pa lidhje në katalog", value: 3, share: 33.3 }],
      others: { groups: 2, value: 3 } });
    expect(line.tieAtCut).toBeUndefined();
  });

  it("answers payment collected and realized revenue as not recorded, without reading anything", async () => {
    for (const metric of ["payments.collected", "revenue.realized"]) {
      const { data } = await turn({ metric, period: "this_month" });
      expect(data.searchResult).toMatchObject({ kind: "analytics", status: "not_recorded" });
      expect(factOf(data)!.values).toMatchObject({ metric, recorded: false, why: expect.any(String) });
    }
    expect(m.rpcCalls).toEqual([]);
  });

  it("reads nothing while the business's switch is off, and says so", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: false };
    const { data } = await turn({ metric: "orders.count", period: "today" });
    expect(data.searchResult).toMatchObject({ status: "switched_off", reason: "assistant_analytics" });
    expect(m.rpcCalls).toEqual([]);
  });

  it("refuses a metric whose module is off", async () => {
    const { data } = await turn({ metric: "messages.inbound", period: "today" }, "ok", access({ modules: ["orders"] }));
    expect(data.searchResult).toMatchObject({ status: "module_off", reason: "inbox" });
    expect(m.rpcCalls).toEqual([]);
  });

  it("returns a grouping or filter the metric does not support to the model with the metric's contract", async () => {
    const { data } = await turn({ metric: "messages.inbound", period: "today", group_by: "product" });
    expect(String((data.proposalRepair as { diagnostic: string }).diagnostic)).toContain("messages.inbound groups by day|week|month|channel");
    const { data: d2 } = await turn({ metric: "customers.new", period: "today", status: "confirmed" });
    expect(String((d2.proposalRepair as { diagnostic: string }).diagnostic)).toContain("customers.new filters by nothing");
    const { data: d3 } = await turn({ metric: "orders.count", period: "last_n_days" });
    expect(String((d3.proposalRepair as { diagnostic: string }).diagnostic)).toContain("last_n_days needs days");
    expect(m.rpcCalls).toEqual([]);
  });

  it("refuses model output outside the contract: a business id, an unknown metric, SQL in a value", async () => {
    for (const args of <Record<string, string>[]>[{ metric: "orders.count", period: "today", business_id: OTHER }, { metric: "orders.sum_all", period: "today" },
      { metric: "orders.count; drop table orders", period: "today" }, { metric: "orders.count", period: "today", product_id: "1 or 1=1" },
      { metric: "orders.count", period: "since 2020" }, { metric: "orders.count", period: "today", status: "draft" }]) {
      const { data } = await turn(args);
      expect(data.proposalRepair, JSON.stringify(args)).toBeDefined();
      expect(data.searchResult).toBeUndefined();
    }
    expect(m.rpcCalls).toEqual([]);
  });

  it("refuses an impossible period at read time with its reason, computing nothing", async () => {
    const { data } = await turn({ metric: "orders.count", period: "range", from: "2030-01-01", to: "2030-01-31" });
    expect(data.searchResult).toMatchObject({ status: "invalid", reason: "period_in_future" });
    expect(m.rpcCalls).toEqual([]);
  });

  it("reads another business's product id as not found", async () => {
    m.rpcResult.mockImplementation(() => ({ data: null, error: { message: "analytics_filter_not_found" } }));
    const { data } = await turn({ metric: "items.units", period: "this_month", product_id: P2 });
    expect(data.searchResult).toMatchObject({ status: "not_found", reason: "filter_not_found" });
  });

  it("refuses a removed membership before the read, and discards a read when membership ends during it", async () => {
    m.role = null;
    const { data } = await turn({ metric: "orders.count", period: "today" });
    expect(data.searchResult).toMatchObject({ status: "denied" });
    expect(m.rpcCalls).toEqual([]);
    m.role = "owner"; m.revokeAfterRead = true; m.actorCalls = 0;
    const { data: after } = await turn({ metric: "orders.count", period: "today" });
    expect(after.searchResult).toMatchObject({ status: "denied", reason: "membership_changed" });
    expect(factOf(after)).toBeUndefined();
  });

  it("lets staff read as owners do (membership and module, as the panel)", async () => {
    m.role = "staff";
    const { data } = await turn({ metric: "orders.count", period: "today" });
    expect(data.searchResult).toMatchObject({ status: "read" });
  });

  it("reports a failed or slow read as unavailable, never as zero", async () => {
    m.rpcResult.mockImplementation(() => ({ data: null, error: { message: "connection reset" } }));
    const { data } = await turn({ metric: "orders.count", period: "today" });
    expect(data.searchResult).toMatchObject({ status: "unavailable", reason: "read_failed" });
    expect(factOf(data)).toBeUndefined();
    // A read that runs until the abort is a timeout.
    m.rpcResult.mockImplementation(() => { vi.setSystemTime(Date.now() + 8_000); return { data: null, error: { message: "aborted" } }; });
    const { data: slow } = await turn({ metric: "orders.count", period: "today" });
    expect(slow.searchResult).toMatchObject({ status: "unavailable", reason: "timeout" });
  });

  it("repairs a clarification that offers more choices than the contract allows, telling the model the limit", async () => {
    m.model.mockReset();
    const clarify = (choices: string[]) => ({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
      output_text: JSON.stringify({ planRelation: null, automation: null, choices, id: null, action: "clarify", changes: [], message: "Çfarë të krahasoj?" }) });
    m.model.mockResolvedValueOnce(clarify(["Porositë", "Vlera", "Klientët e rinj", "Mesazhet", "Pyetjet"])).mockResolvedValueOnce(clarify(["Porositë", "Vlera"]));
    const result = await planRequest(access(), "pyetje", []);
    expect(inputOf(1).data.proposalRepair.instruction).toContain("at most 4");
    expect(result.message).toContain("Çfarë të krahasoj?");
  });

  it("treats the same query in another order or spelling as the same search", async () => {
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "last_n_days", days: "7" }))
      .mockResolvedValueOnce(search({ days: "07", period: "last_n_days", metric: "orders.count" })).mockResolvedValueOnce(answer("ok")).mockResolvedValueOnce(answer("ok"));
    await planRequest(access(), "pyetje", []);
    expect(m.rpcCalls).toHaveLength(1);
    expect(inputOf(2).data.proposalRepair).toMatchObject({ diagnostic: "repeated_search" });
  });

  it("puts datasets the presentation protocol accepts on the turn, by a stable id, once per query", async () => {
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: null, n: 5, total: 5, value: 5 }], groupCounts: { "": 2 },
      groups: [{ key: "confirmed", currency: null, n: 3, total: 3, value: 3 }, { key: "submitted", currency: null, n: 2, total: 2, value: 2 }] }));
    const turnState = newReaderTurn();
    await runReader(access(), "analytics", { metric: "orders.count", period: "this_month", group_by: "status" }, turnState);
    await runReader(access(), "analytics", { metric: "orders.count", period: "this_month", group_by: "status" }, turnState);
    const ids = Object.keys(turnState.datasets);
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatch(/^an_[0-9a-f]{16}$/);
    const out = { datasets: Object.values(turnState.datasets).map(dataset => ({ dataset })) };
    expect(Dataset.safeParse(out.datasets[0].dataset).success).toBe(true);
    expect(out.datasets[0]).toMatchObject({
      dataset: { shape: "distribution", provenance: { reader: "assistant.reader.analytics", businessId: BUSINESS }, parts: [{ key: "confirmed", label: "E konfirmuar", value: 3 }, { key: "submitted", value: 2 }] } });
  });
});

// Integration of Step 1b with the Generative UI (integration/analytics-genui only): one dataset pipeline.
describe("analytics datasets in the presentation offer", () => {
  const compose = (presentation: unknown) => ({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
    output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, action: "clarify", changes: [], message: "Këtë muaj pate 5 porosi [c1].", presentation }) });
  it("offers the analytics dataset to the answer call and renders a composition bound to it with the server's numbers", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
    m.rpcResult.mockImplementation((p: Record<string, unknown>) => rpc({ totals: [{ currency: null, n: 0, total: 0, value: Date.parse(p.p_from as string) > Date.parse("2026-11-15T00:00:00Z") ? 5 : 4 }] }));
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "this_month", compare: "previous_elapsed" }));
    // The id is only known after the read: answer on the second call with a composition bound to whatever was offered.
    m.model.mockImplementationOnce(async (request: { input: string }) => {
      const offer = JSON.parse(request.input).presentation.datasets as { id: string; shape: string; hasPrevious?: boolean }[];
      expect(offer).toEqual([expect.objectContaining({ id: expect.stringMatching(/^an_[0-9a-f]{16}$/), shape: "scalar", hasPrevious: true })]);
      return compose({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["p", "m"] },
        { id: "p", type: "prose", text: "Këtë muaj pate 5 porosi [c1]." }, { id: "m", type: "metric", data: offer[0].id, delta: true }] });
    });
    const result = await planRequest(access(), "si po shkon ky muaj?", []);
    const surface = result.blocks!.find(b => b.type === "surface") as { data: Record<string, { shape: string; value: number; previous: number; provenance: { reader: string } }> };
    expect(Object.values(surface.data)).toEqual([expect.objectContaining({ shape: "scalar", value: 5, previous: 4, provenance: expect.objectContaining({ reader: "assistant.reader.analytics" }) })]);
  });
  it("shows every currency of one result even when the composition binds only one (B3, 2026-12-12: 363 EUR was left out)", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: "ALL", n: 29, total: 56950, value: 56950 }, { currency: "EUR", n: 2, total: 363, value: 363 }] }));
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.value", period: "this_month" }));
    m.model.mockImplementationOnce(async (request: { input: string }) => {
      const offer = JSON.parse(request.input).presentation.datasets as { id: string; currency?: string; partsWith?: string[] }[];
      // The model is told which datasets are parts of one result.
      expect(offer).toHaveLength(2);
      const all = offer.find(d => d.currency === "ALL")!, eur = offer.find(d => d.currency === "EUR")!;
      expect(all.partsWith).toEqual([eur.id]); expect(eur.partsWith).toEqual([all.id]);
      return compose({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["p", "g"] },
        { id: "p", type: "prose", text: "Vlera e porosive këtë muaj [c1]." }, { id: "g", type: "grid", columns: 2, children: ["v"] },
        { id: "v", type: "metric", data: all.id, delta: false }] });
    });
    const result = await planRequest(access(), "Më trego në karta vlerën e porosive këtë muaj.", []);
    const surface = result.blocks!.find(b => b.type === "surface") as { components: { id: string; type: string; data?: string; children?: string[] }[]; data: Record<string, { value: number; currency: string }> };
    expect(Object.values(surface.data).map(d => [d.currency, d.value]).sort()).toEqual([["ALL", 56950], ["EUR", 363]]);
    // The EUR card sits beside the ALL card, in the same grid.
    expect(surface.components.find(c => c.id === "g")!.children).toHaveLength(2);
    expect(surface.components.filter(c => c.type === "metric")).toHaveLength(2);
  });

  it("keeps every currency in a text-only answer, a refused composition, the stored reply and its copy text", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: "ALL", n: 29, total: 56950, value: 56950 }, { currency: "EUR", n: 2, total: 363, value: 363 }] }));
    const parts = (blocks: unknown[] | undefined) => (blocks ?? []).find(b => (b as { title?: string }).title === "Vlerat sipas monedhës") as { items: { label: string; note: string }[] } | undefined;
    // 1. The model answers in text and names only ALL.
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.value", period: "this_month" })).mockResolvedValueOnce(answer("Këtë muaj vlera ishte 56 950 ALL [c1]."));
    const text = await planRequest(access(), "Sa është vlera e porosive?", []);
    expect(parts(text.blocks)!.items.map(i => i.note)).toEqual([expect.stringContaining("ALL"), expect.stringContaining("EUR")]);
    expect(text.message).toMatch(/363[^\n]*EUR/);
    // What history stores and reads back, and what the copy button copies (the message), still hold EUR.
    expect(parseBlocks(JSON.parse(JSON.stringify(storableBlocks(text.blocks, BUSINESS))))).toContainEqual(expect.objectContaining({ title: "Vlerat sipas monedhës" }));
    // 2. The composition is refused: the plain answer keeps both.
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.value", period: "this_month" }))
      .mockResolvedValueOnce(compose({ root: "root", components: [{ id: "root", type: "metric", data: "an_0000000000000000", delta: false }] }));
    const refused = await planRequest(access(), "Ma trego në kartë.", []);
    expect(refused.blocks?.some(b => b.type === "surface")).toBe(false);
    expect(parts(refused.blocks)!.items).toHaveLength(2);
    // 3. A surface that shows both needs no summary.
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.value", period: "this_month" }));
    m.model.mockImplementationOnce(async (request: { input: string }) => {
      const offer = JSON.parse(request.input).presentation.datasets as { id: string }[];
      return compose({ root: "v", components: [{ id: "v", type: "metric", data: offer[0].id, delta: false }] });
    });
    const shown = await planRequest(access(), "Ma trego në kartë.", []);
    expect(shown.blocks?.some(b => b.type === "surface")).toBe(true);
    expect(parts(shown.blocks)).toBeUndefined();
    expect(shown.message).toMatch(/363[^\n]*EUR/);
  });

  it("an explicit subset is shown as one, with its scope in the label: no other currency is added", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
    m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: "ALL", n: 29, total: 56950, value: 56950 }] }));
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.value", period: "this_month", currency: "ALL" }));
    m.model.mockImplementationOnce(async (request: { input: string }) => {
      const offer = JSON.parse(request.input).presentation.datasets as { id: string; label: string; partsWith?: string[] }[];
      expect(offer).toEqual([expect.objectContaining({ label: expect.stringContaining("(vetëm ALL)") })]);
      expect(offer[0].partsWith).toBeUndefined();
      return compose({ root: "v", components: [{ id: "v", type: "metric", data: offer[0].id, delta: false }] });
    });
    const result = await planRequest(access(), "Sa është vlera vetëm në lekë?", []);
    const surface = result.blocks!.find(b => b.type === "surface") as { data: Record<string, { label: string; currency: string }> };
    expect(Object.values(surface.data)).toEqual([expect.objectContaining({ currency: "ALL", label: expect.stringContaining("vetëm ALL") })]);
  });

  it("cites a count of the agent's readings as an AI interpretation, never as a verified fact", async () => {
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "interest.customers", period: "this_month" })).mockResolvedValueOnce(answer("5 klientë treguan interes [c1]."));
    const interest = await planRequest(access(), "sa klientë treguan interes?", []);
    expect(interest.blocks).toContainEqual(expect.objectContaining({ type: "metrics", items: [expect.objectContaining({ note: "Interpretim i AI-së" })] }));
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "this_month" })).mockResolvedValueOnce(answer("5 porosi [c1]."));
    const orders = await planRequest(access(), "sa porosi?", []);
    expect(orders.blocks).toContainEqual(expect.objectContaining({ type: "metrics", items: [expect.objectContaining({ note: "Fakt i verifikuar" })] }));
  });

  it("refuses a composition bound to an id that was not offered, and keeps the plain answer", async () => {
    m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
    m.model.mockReset();
    m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "this_month" }))
      .mockResolvedValueOnce(compose({ root: "root", components: [{ id: "root", type: "metric", data: "an_0000000000000000", delta: false }] }));
    const result = await planRequest(access(), "sa porosi?", []);
    expect(result.blocks?.some(b => b.type === "surface") ?? false).toBe(false);
    expect(result.message).toContain("5 porosi");
  });
});
