import { beforeEach, expect, it, vi } from "vitest";

/**
 * Phase 4 entity readers and adapters: authorization and modules as every reader, this business's rows only, no write,
 * evidence classes kept apart, no personal values beyond a display name, numbers only from the analytics path, and
 * every dataset valid in the presentation protocol.
 */
const m = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  calls: [] as [string, string, unknown[]][],
  writes: [] as string[],
  operationActor: vi.fn(),
  runAnalytics: vi.fn(),
  preview: vi.fn(),
  loadVisualVersion: vi.fn(),
  events: vi.fn(),
}));
function chain(table: string) {
  const query: Record<string, unknown> = {};
  for (const name of ["select", "eq", "neq", "gte", "in", "or", "order", "limit", "is"])
    query[name] = (...args: unknown[]) => { m.calls.push([table, name, args]); return query; };
  for (const name of ["insert", "update", "upsert", "delete"]) query[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("reader_wrote"); };
  query.maybeSingle = () => Promise.resolve(m.tables[table] ?? { data: null, error: null });
  query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(m.tables[table] ?? { data: [], error: null }).then(resolve, reject);
  return query;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: chain, rpc: (name: string) => { m.writes.push(`rpc.${name}`); throw new Error("reader_called_rpc"); } }) }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: m.operationActor }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("./analytics/executor", () => ({ runAnalytics: m.runAnalytics }));
vi.mock("@/lib/orchestration/automatic-process", async original => ({ ...(await original<typeof import("@/lib/orchestration/automatic-process")>()), automaticProcessPreview: m.preview }));
vi.mock("@/lib/workflows/visual/store", () => ({ loadVisualVersion: m.loadVisualVersion }));

import { Dataset } from "@/lib/presentation/protocol";
import { newReaderTurn, runReader } from "./readers";
import { flowGraphs, ownProductImage } from "./entity-readers";
import { searchDatasets } from "./reader-datasets";
import type { Access } from "./ticket";

const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "44444444-4444-4444-8444-444444444444", CUSTOMER = "55555555-5555-4555-8555-555555555555", CONV = "66666666-6666-4666-8666-666666666666";
const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (over: Partial<Access> = {}): Access => ({ userId: ME, businessId: BUSINESS, modules: ["products", "orders", "customers", "inbox", "agents", "workflows"],
  catalogSource: "internal", session: { slug: "zana", request }, ...over });
/** An analytics reading as runAnalytics returns it: the built fact, here a count or per-currency money. */
const reading = (fact: Record<string, unknown>, complete = true) => ({ status: "read", ms: 3, period: {}, built: { fact, complete, reasons: [], datasets: [], mainId: "an_x" } });
const product = { id: PRODUCT, name: "Puzzle", price_amount: 2200, currency: "ALL", price_mode: "fixed", price_max: null, price_unit: null, other_prices: { EUR: 25 },
  is_active: true, archived_at: null, availability: "available", stock_mode: "off", stock_quantity: null, image_url: null, item_kind: "product", created_at: "2026-11-15T10:00:00Z" };
const valid = (datasets: Record<string, unknown>) => Object.values(datasets).every(d => Dataset.safeParse(d).success);

beforeEach(() => {
  m.tables = {}; m.calls = []; m.writes = [];
  for (const fn of [m.operationActor, m.runAnalytics, m.preview, m.loadVisualVersion, m.events]) fn.mockReset();
  m.operationActor.mockResolvedValue({ userId: ME });
  m.events.mockResolvedValue(undefined);
});

it("a product: its record, units ordered and interest by evidence class, all from this business, as protocol datasets", async () => {
  m.tables.products = { data: product, error: null };
  m.runAnalytics.mockImplementation(async (_s: unknown, a: { metric: string }) => a.metric === "items.units" ? reading({ total: 32 })
    : a.metric === "products.requested" ? reading({ total: 3, coverage: { recordsFrom: "2026-12-20", current: "partial" } }, false) : reading({ total: a.metric === "products.presented" ? 14 : 5 }));
  const turn = newReaderTurn();
  const result = await runReader(access(), "product_detail", { product_id: PRODUCT }, turn);
  expect(result.status).toBe("read");
  expect(m.calls).toContainEqual(["products", "eq", ["business_id", BUSINESS]]);
  expect(m.writes).toEqual([]);
  // Every number is the analytics path's, filtered to this product.
  expect(m.runAnalytics.mock.calls.map(c => [c[1].metric, c[1].product_id, c[1].period, c[1].days])).toEqual([
    ["items.units", PRODUCT, "last_n_days", 30], ["products.presented", PRODUCT, "last_n_days", 30], ["products.referenced", PRODUCT, "last_n_days", 30], ["products.requested", PRODUCT, "last_n_days", 30]]);
  expect(result.facts?.[0]).toMatchObject({ class: "verified", values: { product: "Puzzle", price: expect.stringContaining("25 EUR"), status: "Aktiv", stock: "Pa ndjekje stoku" } });
  expect(result.facts?.find(f => f.values?.productMetric === "requested")).toMatchObject({ class: "ai_interpretation", standing: "incomplete" });
  const key = `product_${PRODUCT.slice(0, 8)}`;
  expect(Object.keys(turn.datasets).sort()).toEqual([key, `${key}_interest`, `${key}_units`]);
  expect(turn.datasets[`${key}_units`]).toMatchObject({ shape: "scalar", value: 32 });
  expect(turn.datasets[`${key}_interest`]).toMatchObject({ shape: "records", provenance: { partial: true },
    rows: [{ values: { evidence: "Agjenti ia paraqiti", customers: 14 } }, { values: { customers: 5 } }, { values: { evidence: expect.stringContaining("interpretim i AI"), customers: 3 } }] });
  expect(valid(turn.datasets)).toBe(true);
});

it("a product of another business is not found; without the module nothing is read; a removed membership is denied", async () => {
  expect((await runReader(access(), "product_detail", { product_id: PRODUCT }, newReaderTurn())).status).toBe("not_found");
  m.calls = [];
  expect((await runReader(access({ modules: ["orders"] }), "product_detail", { product_id: PRODUCT }, newReaderTurn())).status).toBe("module_off");
  expect(m.calls).toEqual([]);
  m.operationActor.mockRejectedValueOnce(new Error("unauthorized"));
  expect((await runReader(access(), "product_detail", { product_id: PRODUCT }, newReaderTurn())).status).toBe("denied");
});

it("a product's numbers are missing, not zero, when the analytics switch is off", async () => {
  m.tables.products = { data: product, error: null };
  m.runAnalytics.mockResolvedValue({ status: "switched_off", reason: "assistant_analytics" });
  const turn = newReaderTurn();
  const result = await runReader(access(), "product_detail", { product_id: PRODUCT }, turn);
  expect(result).toMatchObject({ status: "read", complete: false, reason: expect.stringContaining("switched_off") });
  expect(Object.keys(turn.datasets)).toEqual([`product_${PRODUCT.slice(0, 8)}`]);
});

it("a customer: the record with a display name only, declared fields without their values, the agent's reading apart, orders per currency", async () => {
  m.tables.customers = { data: { id: CUSTOMER, display_name: "Ana", username: "ana", phone: "+355691234567", created_at: "2026-11-01T10:00:00Z", archived_at: null }, error: null };
  m.tables.conversations = { data: [{ id: CONV, channel: "instagram", lead_status: "won", lead_at: "2026-12-03T10:00:00Z", instagram_participant_id: "ig-ana", whatsapp_participant_id: null }], error: null };
  m.tables.conversation_profiles = { data: [{ participant_id: "ig-ana", channel: "instagram", updated_at: "2026-12-03T10:00:00Z",
    profile: { city: { value: "Tiranë", validated: true }, phone: { value: "+355691234567", validated: true }, address: { value: "Rr. X", validated: false } } }], error: null };
  m.runAnalytics.mockResolvedValue(reading({ total: [{ currency: "ALL", value: 6600, records: 3 }, { currency: "EUR", value: 25, records: 1 }], gaps: {} }));
  const turn = newReaderTurn();
  const result = await runReader(access(), "customer_detail", { customer_id: CUSTOMER }, turn);
  expect(m.runAnalytics.mock.calls[0][1]).toMatchObject({ metric: "orders.value", customer_id: CUSTOMER, period: "last_n_days", days: 366 });
  const text = JSON.stringify(result);
  // No contact value reaches the planner or the datasets: not the phone, not the city, not the address.
  for (const secret of ["+355691234567", "Tiranë", "Rr. X"]) { expect(text).not.toContain(secret); expect(JSON.stringify(turn.datasets)).not.toContain(secret); }
  expect(result.facts?.map(f => f.class)).toEqual(["verified", "customer_declared", "ai_interpretation", "verified"]);
  expect(result.facts?.[1].values).toEqual({ declaredFields: ["phone", "city"] });
  const key = `customer_${CUSTOMER.slice(0, 8)}`;
  expect(turn.datasets[key]).toMatchObject({ shape: "records", rows: [{ values: { name: "Ana", channel: "Instagram", orders: 4 } }] });
  expect(turn.datasets[`${key}_value_all`]).toMatchObject({ unit: "money", currency: "ALL", value: 6600 });
  expect(turn.datasets[`${key}_value_eur`]).toMatchObject({ unit: "money", currency: "EUR", value: 25 });
  expect(turn.datasets[`${key}_declared`]).toMatchObject({ rows: [{ values: { field: "Telefoni", state: "E dhënë" } }, { values: { field: "Qyteti" } }] });
  expect(turn.datasets[`${key}_interest`]).toMatchObject({ label: expect.stringContaining("interpretim i AI"), rows: [{ values: { state: "U bë klient" } }] });
  expect(valid(turn.datasets)).toBe(true);
  expect(m.calls.filter(c => c[1] === "eq" && c[2][0] === "business_id").every(c => c[2][1] === BUSINESS)).toBe(true);
});

it("staff without the customers module cannot read a customer", async () => {
  expect((await runReader(access({ modules: ["orders", "products"] }), "customer_detail", { customer_id: CUSTOMER }, newReaderTurn())).status).toBe("module_off");
});

const graph = { version: 2 as const, name: "P", nodes: [
  { id: "a", kind: "start" as const, label: "Fillimi", position: { x: 0, y: 0 }, config: {} },
  { id: "b", kind: "product" as const, label: "Zgjedh produktin", position: { x: 0, y: 0 }, config: {} },
  { id: "c", kind: "confirm" as const, label: "Konfirmimi", position: { x: 0, y: 0 }, config: {} },
  { id: "d", kind: "end" as const, label: "Përfundon", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "e1", source: "a", target: "b", port: "next" as const }, { id: "e2", source: "b", target: "c", port: "next" as const }, { id: "e3", source: "c", target: "d", port: "yes" as const }],
  flows: [{ id: "auto_order", label: "Porosi", kind: "order" as const, entryNodeId: "a", nodeIds: ["a", "b", "c", "d"] }] };

it("the process: the automatic one when the business runs none of its own, as a protocol graph; nothing is stored", async () => {
  m.tables.visual_workflows = { data: { published_version_id: null, enabled: false }, error: null };
  m.preview.mockResolvedValue({ readiness: [], graph });
  const turn = newReaderTurn();
  const result = await runReader(access(), "workflow", {}, turn);
  expect(result.facts?.[0].values).toMatchObject({ source: "automatic", flow: "auto_order", steps: 4 });
  expect(turn.datasets.workflow_auto_order).toEqual(expect.objectContaining({ shape: "graph",
    nodes: [{ key: "n1", label: "Fillimi", kind: "start" }, { key: "n2", label: "Zgjedh produktin", kind: "step" }, { key: "n3", label: "Konfirmimi", kind: "confirm" }, { key: "n4", label: "Përfundon", kind: "end" }],
    edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }, { from: "n3", to: "n4", label: "po" }] }));
  expect(valid(turn.datasets)).toBe(true);
  expect(m.writes).toEqual([]);
  // The business's own published workflow wins when it runs.
  m.tables.visual_workflows = { data: { published_version_id: "v1", enabled: true }, error: null };
  m.loadVisualVersion.mockResolvedValue({ graph: { ...graph, flows: [{ ...graph.flows[0], id: "mine", label: "E imja" }] } });
  expect((await runReader(access(), "workflow", {}, newReaderTurn())).facts?.[0].values).toMatchObject({ source: "own", flow: "mine" });
  expect(m.loadVisualVersion).toHaveBeenCalledWith(BUSINESS, "v1");
});

it("a graph larger than the protocol allows is cut and says so", () => {
  const big = { ...graph, nodes: Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, kind: "collect" as const, label: `Hapi`, position: { x: 0, y: 0 }, config: {} })),
    edges: Array.from({ length: 29 }, (_, i) => ({ id: `e${i}`, source: `x${i}`, target: `x${i + 1}`, port: "next" as const })),
    flows: [{ id: "f", label: "F", kind: "custom" as const, entryNodeId: "x0", nodeIds: Array.from({ length: 30 }, (_, i) => `x${i}`) }] };
  const [flow] = flowGraphs(big);
  expect(flow.nodes).toHaveLength(24);
  expect(flow.edges).toHaveLength(23);
  expect(flow.cut).toBe(true);
});

it("readiness: each automatic capability done or pending with the server's own reason, as steps", async () => {
  m.preview.mockResolvedValue({ graph: null, readiness: [{ capability: "orders", ready: true, reason: "Agjenti merr porosi." },
    { capability: "bookings", ready: false, reason: "Shto të paktën një shërbim aktiv që pranon rezervime." }] });
  const turn = newReaderTurn();
  await runReader(access(), "readiness", {}, turn);
  expect(turn.datasets.readiness).toMatchObject({ shape: "steps", steps: [{ key: "orders", label: "Merr porosi", state: "done" },
    { key: "bookings", label: expect.stringMatching(/^Rezervon · Shto/), state: "pending" }] });
  expect(valid(turn.datasets)).toBe(true);
});

it("search adapters: collections of this business's rows, money per currency or as text, no phone, grouped results left out", () => {
  const ids = [PRODUCT, CUSTOMER];
  const one = searchDatasets({ kind: "product", total: 5, rows: [{ id: ids[0], name: "Puzzle", price_amount: 2200, currency: "ALL", is_active: true }, { id: ids[1], name: "Kuti", price_amount: 500, currency: "ALL", archived_at: "x" }] }, BUSINESS);
  expect(one.products).toMatchObject({ entity: "product", total: 5, label: "Produktet · 2 nga 5", provenance: { partial: true },
    fields: [{ key: "name" }, { key: "amount", type: "money", currency: "ALL" }, { key: "status" }], rows: [{ values: { amount: 2200, status: "Aktiv" } }, { values: { status: "Arkivuar" } }] });
  const mixed = searchDatasets({ kind: "product", total: 2, rows: [{ id: ids[0], name: "A", price_amount: 2200, currency: "ALL" }, { id: ids[1], name: "B", price_amount: 25, currency: "EUR" }] }, BUSINESS);
  expect(mixed.products).toMatchObject({ fields: [{}, { key: "amount", type: "text" }, {}], rows: [{ values: { amount: "2200 ALL" } }, { values: { amount: "25 EUR" } }] });
  const customers = searchDatasets({ kind: "customer", total: 1, rows: [{ id: CUSTOMER, display_name: null, username: "ana", phone: "+355691234567", created_at: "2026-11-01T10:00:00Z" }] }, BUSINESS);
  expect(JSON.stringify(customers)).not.toContain("+355");
  expect(customers.customers).toMatchObject({ entity: "customer", rows: [{ values: { name: "@ana" } }] });
  const orders = searchDatasets({ kind: "order", total: 1, rows: [{ id: PRODUCT, order_number: 1043, status: "submitted", total_amount: 58, currency: "EUR", created_at: "2026-12-07T10:00:00Z" }] }, BUSINESS);
  expect(orders.orders).toMatchObject({ entity: "order", rows: [{ values: { number: "#1043", status: "E përcjellë", amount: 58 } }] });
  expect(searchDatasets({ kind: "product", rows: [{ id: PRODUCT, name: "A" }], groups: { field: "x" } }, BUSINESS)).toEqual({});
  expect(searchDatasets({ kind: "conversation", rows: [{ id: PRODUCT }] }, BUSINESS)).toEqual({});
  expect(searchDatasets({ kind: "product", rows: [{ id: "not-a-uuid", name: "A" }] }, BUSINESS)).toEqual({});
  expect(valid({ ...one, ...mixed, ...customers, ...orders })).toBe(true);
});

it("a product image only from this business's own storage folder", () => {
  const base = "https://db.agjenti.app";
  expect(ownProductImage(`${base}/storage/v1/object/public/product-images/${BUSINESS}/a.png`, BUSINESS, base)).not.toBeNull();
  expect(ownProductImage(`${base}/storage/v1/object/public/product-images/${OTHER}/a.png`, BUSINESS, base)).toBeNull();
  expect(ownProductImage(`https://evil.example/product-images/${BUSINESS}/a.png`, BUSINESS, base)).toBeNull();
  expect(ownProductImage(`${base}/storage/v1/object/public/product-images/${BUSINESS}/../${OTHER}/a.png`, BUSINESS, base)).toBeNull();
});
