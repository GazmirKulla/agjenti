import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Progressive Tool Results, Stage 2a (follow_up, order_detail), on the real planner path: the harness of
 * read-data.integration.test.ts (Stage 1) with the real order and follow-up readers. readProposal, runSearch, the
 * readers, fitting, dataset builders, composition, citations and finish are the real code; only the model, the
 * database, the courier read and the follow-up snapshot are stand-ins. Each case runs the same scripted turn with
 * Stage 2a off (no session), Stage 1 only and Stage 2a, so what the reader allowlist changes is what the assertions name.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const m = vi.hoisted(() => ({
  model: vi.fn(), events: vi.fn(), writes: [] as string[], tables: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>, shipment: null as unknown,
  loadAttention: vi.fn(), loadFindings: vi.fn(), loadLearning: vi.fn(),
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: unknown) => void m.events(events) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"]) chain[name] = () => chain;
    chain.eq = (key: string, value: unknown) => { filters.push([key, value]); return chain; };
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
  // The analytics function answers from the fixture's rows; any other function is refused as a possible write.
  rpc: (name: string, args: { p_metric?: string }) => name === "allowed_business_modules" ? Promise.resolve({ data: null, error: null })
    : name === "assistant_analytics" ? { abortSignal: () => Promise.resolve(args.p_metric && m.analytics[args.p_metric]
      ? { data: m.analytics[args.p_metric], error: null } : { data: null, error: { message: "analytics_unknown_metric" } }) }
    : (m.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    if (businessId !== BUSINESS) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Biznesi", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));
vi.mock("./proactive-actions-service", async original => ({
  ...await original<typeof import("./proactive-actions-service")>(),
  ownerAccess: async (slug: string) => {
    if (slug !== "biz") throw Object.assign(new Error("Briefing unavailable"), { status: 403 });
    return { userId: ME, businessId: BUSINESS, name: "Biznesi" };
  },
  actionsEnabled: async () => true,
}));
vi.mock("./attention", () => ({ loadAttention: m.loadAttention }));
vi.mock("./attention-findings-service", () => ({ loadFindings: m.loadFindings }));
vi.mock("./learning-service", () => ({ loadLearning: m.loadLearning }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => m.shipment }));

import { PARTIAL_FROM_READINGS, planRequest } from "./service";
import { readDataSession, type ReadDataReader, type ReadDataSession } from "./read-data";
import { dataReaders } from "./stream-policy";
import { readStoredSurface } from "@/lib/presentation/validate";
import { createStreamDecoder, encodeEvent, isDataUnit } from "./stream-protocol";
import type { Access } from "./ticket";
import type { Surface } from "@/lib/presentation/protocol";

const ORDER = "33333333-3333-4333-8333-333333333333", CONV = "44444444-4444-4444-8444-444444444444";
const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const accessWith = (data?: ReadDataSession): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal",
  session: { slug: "biz", request, ...(data ? { data } : {}) } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => proposal({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
type Input = { presentation?: { datasets: { id: string }[] } } & Record<string, unknown>;
/** The answer binds one offered dataset (by id) in a metric or table, and nothing else. */
const composeBinding = (id: string, type: "table" | "metric" = "table") => async (req: { input: string }) => {
  const input = JSON.parse(req.input) as Input;
  if (!input.presentation!.datasets.some(d => d.id === id)) throw new Error(`not offered: ${id}`);
  return proposal({ action: "clarify", message: "Porosia #123 ka dy artikuj; punët për t’u ndjekur u lexuan gjithashtu.",
    presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["c"] },
      type === "table" ? { id: "c", type: "table", data: id, fields: ["product", "quantity"], rows: null, sort: null, filter: null, adjust: null }
        : { id: "c", type: "metric", data: id, delta: false }] } });
};
const orderThenFollowUps = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" })).mockResolvedValueOnce(search("follow_up"));
const inputs = () => m.model.mock.calls.map(([req]) => { const { now: _now, ...rest } = JSON.parse(req.input); void _now; return rest; });
const readDataEvents = () => m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.read_data");

/** off: no session (switch off); a reader list: the switch on with that allowlist (as the route builds it). */
async function turn(script: () => void, readers: readonly ReadDataReader[] | "off", emit: "capture" | "none" = "capture") {
  m.model.mockReset(); m.events.mockClear();
  script();
  const units: { unit: string; surface: Surface }[] = [];
  const data = readers === "off" ? undefined : readDataSession(true, "sq", performance.now(), readers);
  if (data && emit === "capture") data.emit = (unit, surface) => { units.push({ unit, surface }); return true; };
  let result: Awaited<ReturnType<typeof planRequest>> | undefined, error: unknown;
  try { result = await planRequest(accessWith(data), "Ku është porosia 123 dhe çfarë kam për të ndjekur?", []); } catch (e) { error = e; }
  return { result, error, units, data, inputs: inputs(), calls: m.model.mock.calls.length, events: readDataEvents() };
}
const STAGE1 = dataReaders(undefined), STAGE2A = dataReaders("analytics,follow_up,order_detail");

// Private and internal values in the fixture that must never travel in a unit (they may be in the database row).
const PRIVATE = ["Ana Hoxha", "+355691234567", "Rruga e Durrësit", "Tiranë", "WEB-998877", CONV, "Thirr klientin", "Rruga e re 5", "pret përgjigje"];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = {
    businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: false,
      attention_understanding: true, proactive_actions: true, learning_reflection: false },
    orders: [{ id: ORDER, business_id: BUSINESS, order_number: 123, status: "submitted", total_amount: 4500, currency: "ALL", created_at: "2026-12-10T09:00:00Z",
      updated_at: "2026-12-11T09:00:00Z", conversation_id: CONV, external_system: "external", external_order_id: "WEB-998877", external_status: "processing",
      external_status_label: "Në përpunim", external_status_at: "2026-12-11T10:00:00Z", external_removed_at: null, fulfillment: null, payment: null,
      customer: { name: "Ana Hoxha", phone: "+355691234567", address: "Rruga e Durrësit 12", city: "Tiranë" }, delivery: null,
      order_items: [{ quantity: 2, position: 0, options: null, products: { name: "Fustan liri" } }, { quantity: 1, position: 1, options: { website_product: "Shall leshi" }, products: null }] }],
    order_changes: [{ business_id: BUSINESS, order_id: ORDER, source: "owner", status: "applied", changes: { address: "Rruga e re 5", phone: "+355691234567" }, created_at: "2026-12-11T08:00:00Z" }],
  };
  m.shipment = { state: "created", courier: "Express 24", status: { id: 3, label: "Në dorëzim", at: "2026-12-12T09:00:00Z" },
    events: [{ statusId: 3, label: "Në dorëzim", notes: "Thirr klientin para mbërritjes", at: "2026-12-12T09:00:00Z" }] };
  m.loadAttention.mockResolvedValue({ items: [
    { id: "fu-1", kind: "unanswered_customer", title: "Klient pa përgjigje", detail: "Ana Hoxha pret përgjigje që prej 3 orësh", severity: "urgent", evidence: { since: "2026-12-16T09:00:00Z" }, href: "/b/biz/inbox/x" },
    { id: "fu-2", kind: "conversation", title: "Ana Hoxha: propozim i hapur", detail: "Fustan liri", evidence: { since: "2026-12-15T09:00:00Z" }, href: "/b/biz/inbox/y" },
  ], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: false });
  m.loadLearning.mockResolvedValue({ enabled: false });
});

describe("the reader allowlist changes nothing the planner sees", () => {
  it("off, Stage 1 and Stage 2a: the same model requests, inputs and message; Stage 1 stores today's reply; 2a adds only the section", async () => {
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items"));
    const off = await turn(script, "off"), stage1 = await turn(script, STAGE1), on = await turn(script, STAGE2A);
    expect(off.error ?? stage1.error ?? on.error).toBeUndefined();
    expect(off.calls).toBe(3);
    expect(stage1.calls).toBe(off.calls);
    expect(on.calls).toBe(off.calls);
    expect(stage1.inputs).toEqual(off.inputs);
    expect(on.inputs).toEqual(off.inputs);
    // Stage 1 (analytics only): nothing collected, nothing sent, the reply exactly as off.
    expect(stage1.units).toEqual([]);
    expect(stage1.data!.collected).toBe(0);
    expect(stage1.result).toEqual(off.result);
    // Stage 2a: the answer's message and blocks kept exactly, then one section.
    expect(on.result!.message).toBe(off.result!.message);
    const offBlocks = off.result!.blocks!, onBlocks = on.result!.blocks!;
    expect(onBlocks.slice(0, -1)).toEqual(offBlocks);
    const section = onBlocks.at(-1) as Surface;
    expect(section).toMatchObject({ type: "surface", root: "read_data" });
    // Only units can be sectioned: the order's total and the follow-ups (§15.8: items and timeline are never units).
    expect(Object.keys(section.data).sort()).toEqual(["follow_ups", "order123_total"]);
    expect(readStoredSurface(section).ok).toBe(true);
    expect(m.writes).toEqual([]);
  });

  it("units: one per sendable dataset, after each read, valid for this business and reader; dispositions reconcile them", async () => {
    const on = await turn(() => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items")), STAGE2A);
    // §15.8 (owner decision R1): of an order only its total is sent; the answer still binds its items, as without 2a.
    expect(on.units.map(u => u.unit)).toEqual(["order123_total", "follow_ups"]);
    const reader = (u: { surface: Surface }) => Object.values(u.surface.data)[0].provenance.reader;
    expect(on.units.map(reader)).toEqual(["assistant.reader.order_detail", "assistant.reader.follow_up"]);
    for (const u of on.units) {
      expect(readStoredSurface(u.surface).ok).toBe(true); // what the Stage 1 panel (and an old tab) checks before showing
      expect(Object.values(u.surface.data).every(d => d.provenance.businessId === BUSINESS)).toBe(true);
      expect(JSON.stringify(u.surface)).not.toMatch(/"(prose|queries|adjust|calculator|form|choices|token|preview|actionPlan)"/);
      // Through the real wire encoder and decoder, as one data event.
      expect(isDataUnit(u.unit)).toBe(true);
      const [decoded] = createStreamDecoder().push(new TextEncoder().encode(encodeEvent({ type: "data", unit: u.unit, surface: u.surface }, 1)));
      expect(decoded).toEqual({ type: "data", unit: u.unit, surface: u.surface });
    }
    expect(on.data!.collected).toBe(2);
    expect(on.data!.skipped).toEqual({});
    expect(on.data!.transport).toMatchObject({ attempted: 2, invalid: 0, enqueued: 2, dropped: 0 });
    expect(on.data!.dispositions).toEqual({ order123_total: "sectioned", follow_ups: "sectioned" });
    expect(on.events).toEqual([expect.objectContaining({ capability: "assistant.read_data", point: "sectioned", reason: expect.stringMatching(/^b:0:s:2:nr:0:bytes:\d+$/) })]);
  });

  it("a JSON request stores the same reply as a streamed one", async () => {
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items"));
    const streamed = await turn(script, STAGE2A, "capture"), json = await turn(script, STAGE2A, "none");
    expect(json.units).toEqual([]);
    expect(json.data!.transport.attempted).toBe(0);
    expect(json.result).toEqual(streamed.result);
  });
});

describe("what an order unit carries", () => {
  it("no customer name, phone, address, city, conversation, external order id, change values or courier notes; the identifiers it does carry are named", async () => {
    const on = await turn(() => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items")), STAGE2A);
    const wire = JSON.stringify(on.units);
    for (const value of PRIVATE) expect(wire).not.toContain(value);
    // Carried: the business id (provenance, the tenant check) and the order number (key and label). The order's own
    // UUID was carried only by the items table, which is no longer sent (§15.8).
    const uuids = [...new Set(wire.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g))].sort();
    expect(uuids).toEqual([BUSINESS]);
    expect(wire).toContain("Porosia #123 · totali");
    // No product name, website status, courier label or change: none of them is sent before the answer.
    for (const text of ["Fustan liri", "Shall leshi", "Në faqen e biznesit", "Korrieri", "Ndryshim nga ti"]) expect(wire).not.toContain(text);
  });
});

describe("eligibility on the real readers", () => {
  it("an order pending verification with its order system: nothing of it is sent or kept in the section; it stays bindable; follow-ups go on", async () => {
    (m.tables.orders as Record<string, unknown>[])[0].status = "pending_reconciliation";
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_total", "metric"));
    const off = await turn(script, "off"), on = await turn(script, STAGE2A);
    expect(on.inputs).toEqual(off.inputs);
    expect(on.units.map(u => u.unit)).toEqual(["follow_ups"]);
    expect(on.data!.skipped).toEqual({ standing: 1 });
    // The answer binds the order's total exactly as off (the dataset is offered as today); only follow-ups are sectioned.
    expect(on.result!.blocks!.slice(0, -1)).toEqual(off.result!.blocks);
    expect(Object.keys((on.result!.blocks!.at(-1) as Surface).data)).toEqual(["follow_ups"]);
    expect(on.data!.dispositions).toEqual({ follow_ups: "sectioned" });
  });

  it("rollback of one reader: removing order_detail from the list sends and keeps only follow-ups", async () => {
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items"));
    const on = await turn(script, dataReaders("analytics,follow_up")), off = await turn(script, "off");
    expect(on.inputs).toEqual(off.inputs);
    expect(on.units.map(u => u.unit)).toEqual(["follow_ups"]);
    expect(on.data!.skipped).toEqual({});
    expect(Object.keys((on.result!.blocks!.at(-1) as Surface).data)).toEqual(["follow_ups"]);
  });

  it("an unknown or empty setting is Stage 1: nothing of these readers is sent or kept", async () => {
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items"));
    const off = await turn(script, "off");
    for (const value of ["", " ", "orders,followups", "discovery", "ORDER_DETAIL"]) {
      const on = await turn(script, dataReaders(value));
      expect(on.units).toEqual([]);
      expect(on.result).toEqual(off.result);
    }
  });
});

describe("non-answer outcomes keep nothing", () => {
  // P0-3 (partial-recovery.test.ts): repairs exhausted after a read is now the partial reply (Sources of what was read),
  // never a section: no disposition is recorded, and no order line or timeline reaches it as data.
  it("repairs exhausted after the reads: the partial reply, units were live, no section, no dispositions", async () => {
    const on = await turn(() => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" })).mockResolvedValue(search("order_detail", { order_number: "123" })), STAGE2A);
    expect(on.error).toBeUndefined();
    expect(on.result!.message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect((on.result!.blocks ?? []).map(b => (b as { title?: string }).title)).toEqual(["Burimet e lexuara"]); // labels and links only: no order line or timeline
    expect(on.result!.blocks?.some(b => b.type === "surface")).toBe(false);
    expect(on.units.map(u => u.unit)).toEqual(["order123_total"]);
    expect(on.data!.dispositions).toBeUndefined();
    expect(on.events).toEqual([]);
  });

  it("an order that does not exist (or is another business's): no read, no unit", async () => {
    const on = await turn(() => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "999" })).mockImplementationOnce(async () => proposal({ action: "clarify", message: "Nuk e gjeta." })), STAGE2A);
    expect(on.error).toBeUndefined();
    expect(on.units).toEqual([]);
    expect(on.data!.collected).toBe(0);
  });
});

describe("external-system text in an order unit (adversarial)", () => {
  const hostile = "<img src=x onerror=alert(1)> Ana +355 69 123 4567 ana@example.com https://evil.example/x?id=33333333";
  it("is never sent before the answer (§15.8); the authorized answer still shows it, as text, escaped", async () => {
    const row = (m.tables.orders as Record<string, unknown>[])[0];
    row.external_status_label = hostile;
    row.order_items = [{ quantity: 1, position: 0, options: { website_product: hostile }, products: null }];
    m.shipment = { state: "created", courier: "Express 24", status: { id: 3, label: hostile, at: "2026-12-12T09:00:00Z" },
      events: [{ statusId: 3, label: hostile, notes: "Thirr klientin para mbërritjes", at: "2026-12-12T09:00:00Z" }] };
    const on = await turn(() => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items")), STAGE2A);
    const wire = JSON.stringify(on.units);
    // Text no platform mapping controls (website product name and status, courier labels) can hold anything a business
    // system wrote, so units that carry it are not sent at all; nothing here filters or classifies the text.
    expect(on.units.map(u => u.unit)).toEqual(["order123_total", "follow_ups"]);
    for (const text of ["<img", "+355", "ana@example.com", "evil.example", "Thirr klientin"]) expect(wire).not.toContain(text);
    // The final answer is unchanged by 2a: it binds the items as it would without it, and draws them as text.
    const answer = (on.result!.blocks ?? []).filter(b => b.type === "surface" && (b as Surface).root !== "read_data");
    expect(JSON.stringify(answer)).toContain("<img src=x onerror=alert(1)> Ana +355 69 123 4567");
    for (const u of [...on.units, ...answer.map(b => ({ surface: b as Surface }))]) {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { createElement } = await import("react");
      const { PresentationSurface } = await import("@/components/business-assistant/presentation-surface");
      const html = renderToStaticMarkup(createElement(PresentationSurface, { surface: u.surface }));
      expect(html).not.toMatch(/<img src=x/);
      expect(html).not.toMatch(/onerror=alert\(1\)>/);
    }
  });
});

describe("dataset identity in Stage 2a (S2; E-FRESH sends only what a read added, it does not fix identity)", () => {
  const ORDER2 = "33333333-3333-4333-8333-333333333334";
  const second = () => (m.tables.orders as Record<string, unknown>[]).push({ ...(m.tables.orders as Record<string, unknown>[])[0], id: ORDER2, order_number: 124, total_amount: 1200,
    order_items: [{ quantity: 1, position: 0, options: null, products: { name: "Këmishë pambuku" } }] });

  it("two different orders: each its own total; the answer binds one order's items; the totals are sectioned", async () => {
    second();
    const script = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" })).mockResolvedValueOnce(search("order_detail", { order_number: "124" }))
      .mockImplementationOnce(composeBinding("order124_items"));
    const off = await turn(script, "off"), on = await turn(script, STAGE2A);
    expect(on.inputs).toEqual(off.inputs);
    expect(on.units.map(u => u.unit)).toEqual(["order123_total", "order124_total"]);
    expect(on.data!.dispositions).toEqual({ order123_total: "sectioned", order124_total: "sectioned" });
    expect(JSON.stringify(on.result!.blocks)).toContain("Këmishë pambuku");
  });

  it("the same order again (by id after by number): no new dataset, so no new unit; the first read's datasets stand", async () => {
    const script = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" })).mockResolvedValueOnce(search("order_detail", { order_id: ORDER }))
      .mockImplementationOnce(composeBinding("order123_items"));
    const on = await turn(script, STAGE2A);
    expect(on.calls).toBe(3);
    expect(on.units.map(u => u.unit)).toEqual(["order123_total"]);
    expect(on.data!.collected).toBe(1);
  });

  it("the same order number asked twice: a repeated search (repaired, not read), so nothing new", async () => {
    const script = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" })).mockResolvedValueOnce(search("order_detail", { order_number: "123" }))
      .mockImplementationOnce(composeBinding("order123_items"));
    const on = await turn(script, STAGE2A);
    expect(on.units.map(u => u.unit)).toEqual(["order123_total"]);
  });

  it("follow-ups take no filter: a second follow-up read is the same search, repaired, never a second unit", async () => {
    const script = () => m.model.mockResolvedValueOnce(search("follow_up")).mockResolvedValueOnce(search("follow_up"))
      .mockImplementationOnce(async () => proposal({ action: "clarify", message: "Ke dy punë për t’u ndjekur." }));
    const on = await turn(script, STAGE2A);
    expect(on.units.map(u => u.unit)).toEqual(["follow_ups"]);
    expect(m.loadAttention).toHaveBeenCalledTimes(1);
  });

  it("partial: an order whose parcel could not be read is sent, marked partial (not skipped)", async () => {
    m.shipment = undefined; // readShipment failed (the reader catches it): complete false, reason shipment_unavailable
    const on = await turn(() => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items")), STAGE2A);
    const order = on.units.filter(u => u.unit.startsWith("order123"));
    expect(order.length).toBeGreaterThan(0);
    for (const u of order) expect(Object.values(u.surface.data).every(d => d.provenance.partial)).toBe(true);
    expect(on.data!.skipped).toEqual({});
  });
});

describe("evidence fitting on the real service path (S1; review gap: an evidence-budget skip through the service)", () => {
  /** Enough follow-ups that, after the order read, the follow-up read cannot fit all its facts into the evidence budget. */
  const many = () => m.loadAttention.mockResolvedValue({ more: {}, unavailable: [], items: Array.from({ length: 120 }, (_, i) => ({
    id: `fu-${i}`, kind: i % 2 ? "unanswered_customer" : "stale_order", title: `Punë ${i}`, detail: `Përshkrim i gjatë i punës ${i}. `.repeat(8),
    severity: "normal", evidence: { since: "2026-12-15T09:00:00Z" }, href: `/b/biz/inbox/${i}` })) });
  const offered = (input: Input) => input.presentation?.datasets.find(d => d.id === "follow_ups") as { partial?: boolean; id: string } | undefined;
  type Read = { kind: string; reason?: string; facts?: { cite?: string }[] };
  const followUpRead = (input: Record<string, unknown>) => { const data = input.data as { searchResult?: Read; earlierSearchResults?: Read[] } | undefined;
    return [data?.searchResult, ...(data?.earlierSearchResults ?? [])].find(r => r?.kind === "follow_up"); };

  it("a cut follow-up read: its dataset holds only the fitted follow-ups (marked partial), no unit is sent, and the planner input is the same on and off", async () => {
    many();
    const script = () => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items"));
    const off = await turn(script, "off"), on = await turn(script, STAGE2A);
    expect(off.error ?? on.error).toBeUndefined();
    expect(on.inputs).toEqual(off.inputs);
    const last = on.inputs.at(-1) as Input & Record<string, unknown>;
    const read = followUpRead(last);
    expect(read?.reason).toMatch(/^evidence_budget:\d+_facts_left_out$/);
    // What the planner may bind rests only on what it read: the offer is marked partial.
    expect(offered(last)?.partial).toBe(true);
    expect(on.units.map(u => u.unit)).toEqual(["order123_total"]);
    expect(on.data!.skipped).toEqual({ fit: 1 });
  });
});

describe("an order with more than ten recorded changes (review gap)", () => {
  it("is read incomplete: its total is sent marked partial, never as the whole order; nothing private travels", async () => {
    const change = (i: number) => ({ business_id: BUSINESS, order_id: ORDER, source: i % 2 ? "agent" : "owner", status: "applied",
      changes: { address: "Rruga e re 5" }, created_at: `2026-12-11T${String(8 + (i % 10)).padStart(2, "0")}:0${i % 10}:00Z` });
    m.tables.order_changes = Array.from({ length: 11 }, (_, i) => change(i));
    const on = await turn(() => orderThenFollowUps().mockImplementationOnce(composeBinding("order123_items")), STAGE2A);
    expect(on.error).toBeUndefined();
    const order = on.units.filter(u => u.unit.startsWith("order123"));
    expect(order.map(u => u.unit)).toEqual(["order123_total"]);
    for (const u of order) expect(Object.values(u.surface.data).every(d => d.provenance.partial)).toBe(true);
    for (const value of PRIVATE) expect(JSON.stringify(order)).not.toContain(value);
  });
});

describe("Sources of a follow-up answer (A5: a link the stored blocks refuse must not take the whole Sources block with it)", () => {
  it("a follow-up whose link has a fragment (#…): the Sources block is stored, every item listed; the link keeps its page", async () => {
    m.loadAttention.mockResolvedValue({ more: {}, unavailable: [], items: [
      { id: "fu-1", kind: "unanswered_customer", title: "Klient pa përgjigje", detail: "pret", severity: "normal", evidence: { since: "2026-12-16T09:00:00Z" }, href: "/b/biz/inbox/x" },
      { id: "fu-q", kind: "knowledge_request", title: "Pyetje pa përgjigje", detail: "2 pyetje", severity: "normal", evidence: { since: "2026-12-16T09:00:00Z" }, href: "/b/biz/agents/learn?tab=shqyrtim#pyetjet" },
    ] });
    const script = () => m.model.mockResolvedValueOnce(search("follow_up"))
      .mockImplementationOnce(async () => proposal({ action: "clarify", message: "Ke dy punë për t’u ndjekur." }));
    for (const readers of ["off", STAGE2A] as const) {
      const { result, error } = await turn(script, readers);
      expect(error).toBeUndefined();
      const sources = (result!.blocks ?? []).find(b => b.type === "metrics" && (b as { title: string }).title.startsWith("Burimet")) as { items: { label: string; href?: string }[] } | undefined;
      expect(sources?.items).toHaveLength(2);
      expect(sources!.items.map(i => i.href)).toEqual(["/b/biz/inbox/x", "/b/biz/agents/learn?tab=shqyrtim"]);
      expect(result!.message).toContain("Burimet");
    }
  });
});

describe("S2 · dataset identity on the real service path (logical identity from the entity, a changed re-read a new reading)", () => {
  const RUN = { status: "findings", finishedAt: "2026-12-15T00:00:00Z", window: { from: "a", to: "b" }, customers: 30, knowledgeNote: null };
  const findingOf = (id: string, statement: string) => ({ id, level: "pattern", statement, safety: false, hypothesis: null, recommendation: null, records: null,
    evidence: [{ conversationId: CONV, at: "2026-12-14T10:00:00Z", quote: "Kur vjen?" }],
    support: { customers: 3, exact: true, of: 30, contradicting: 0, unrelated: 0, allRuns: 3, timesObserved: 1 },
    window: { from: "2026-12-01", to: "2026-12-14" }, newestSupportAt: "2026-12-14T10:00:00Z", firstSeenAt: "2026-12-02T10:00:00Z", status: "observed", feedback: null });
  /** The answer binds the offered dataset whose label names the given statement, as a metric. */
  const bindLabelled = (statement: string) => async (req: { input: string }) => {
    const input = JSON.parse(req.input) as { presentation?: { datasets: { id: string; label: string }[] } };
    const target = input.presentation?.datasets.find(d => d.label.includes(statement));
    if (!target) return proposal({ action: "clarify", message: "Nuk u gjet." });
    return proposal({ action: "clarify", message: statement, presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["c"] },
      { id: "c", type: "metric", data: target.id, delta: false }] } });
  };
  const offerOf = (input: Record<string, unknown>) => ((input.presentation as { datasets: { id: string; label: string }[] } | undefined)?.datasets ?? []);

  it("two discovery reads with different filters: each finding is offered under its own id, and the answer binds the second read's finding", async () => {
    (m.tables.businesses as Record<string, unknown>).attention_findings = true;
    m.loadFindings.mockResolvedValueOnce({ enabled: true, canRate: true, latestRun: RUN, findings: [findingOf("aaaaaaaa-0000-4000-8000-000000000001", "Gjetja A")] })
      .mockResolvedValueOnce({ enabled: true, canRate: true, latestRun: RUN, findings: [findingOf("bbbbbbbb-0000-4000-8000-000000000002", "Gjetja B")] });
    const script = () => m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(search("discovery", { status: "observed" }))
      .mockImplementationOnce(bindLabelled("Gjetja B"));
    const { result, error, inputs } = await turn(script, "off");
    expect(error).toBeUndefined();
    const offer = offerOf(inputs.at(-1)!);
    expect(offer.filter(d => d.label.includes("Gjetja"))).toHaveLength(2);
    expect(new Set(offer.map(d => d.id)).size).toBe(offer.length);
    const surface = (result!.blocks ?? []).find(b => b.type === "surface") as Surface | undefined;
    expect(surface && Object.values(surface.data).map(d => d.label).join(" ")).toContain("Gjetja B");
    expect(JSON.stringify(surface)).not.toContain("Gjetja A");
  });

  it("the same finding read again unchanged keeps one id (deterministic); the ids carry no customer text", async () => {
    (m.tables.businesses as Record<string, unknown>).attention_findings = true;
    const same = findingOf("aaaaaaaa-0000-4000-8000-000000000001", "Gjetja A");
    m.loadFindings.mockResolvedValue({ enabled: true, canRate: true, latestRun: RUN, findings: [same] });
    const script = () => m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(search("discovery", { status: "observed" }))
      .mockImplementationOnce(bindLabelled("Gjetja A"));
    const first = await turn(script, "off"), second = await turn(script, "off");
    const ids = (input: Record<string, unknown>) => offerOf(input).map(d => d.id);
    expect(ids(first.inputs.at(-1)!).filter(id => id.startsWith("finding"))).toHaveLength(1);
    expect(ids(first.inputs.at(-1)!)).toEqual(ids(second.inputs.at(-1)!));
    for (const id of ids(first.inputs.at(-1)!)) expect(id).toMatch(/^[a-z][a-z0-9_]{0,47}$/);
  });

  it("an order that changed between two reads: the later reading is offered under a new reading id, never as the first one", async () => {
    const script = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" }))
      .mockImplementationOnce(async () => { (m.tables.orders as Record<string, unknown>[])[0].total_amount = 5200; return search("order_detail", { order_id: ORDER }); })
      .mockImplementationOnce(async () => proposal({ action: "clarify", message: "Totali u ndryshua." }));
    const { error, inputs, units } = await turn(script, STAGE2A);
    expect(error).toBeUndefined();
    const ids = offerOf(inputs.at(-1)!).map(d => d.id);
    expect(ids).toContain("order123_total");
    expect(ids).toContain("order123_total_r2");
    expect(units.map(u => u.unit)).toEqual(["order123_total", "order123_total_r2"]);
    const values = units.map(u => Object.values(u.surface.data)[0] as { value: number });
    expect(values.map(v => v.value)).toEqual([4500, 5200]);
  });
});

describe("S2 · persisted replies from before content-derived ids stay readable (history, reload)", () => {
  it("a stored surface keyed finding1_support (the old positional id) still validates and keeps its data", () => {
    const legacy = { type: "surface", version: 2, root: "r", components: [{ id: "r", type: "stack", direction: "vertical", children: ["m"] },
      { id: "m", type: "metric", data: "finding1_support", delta: false }],
      data: { finding1_support: { shape: "scalar", provenance: { reader: "assistant.reader.discovery", businessId: BUSINESS, generatedAt: "2026-12-16T09:00:00Z", partial: true, evidence: "ai_interpretation" },
        label: "Zbulim nga bisedat · klientë që e mbështesin, të paktën", unit: "count", value: 3 } } };
    const read = readStoredSurface(legacy);
    expect(read.ok).toBe(true);
    expect(read.ok && Object.keys(read.surface.data)).toEqual(["finding1_support"]);
  });
});

describe("S2 follow-up · analytics keeps its first holder only because a repeated query is never read again", () => {
  it("the same analytics query asked again (after its values changed) is refused as repeated: one read, one id, no stale binding", async () => {
    const rpc = (n: number) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-16T12:00:00Z", generatedAt: "2026-12-16T12:00:00Z",
      totals: [{ currency: null, n, total: n, value: n }], previous: null, pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null });
    m.analytics = { "orders.count": rpc(57) };
    let asked = 0;
    const script = () => m.model.mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
      .mockImplementationOnce(async () => { m.analytics = { "orders.count": rpc(60) }; return search("analytics", { period: "this_month", metric: "orders.count" }); })
      .mockImplementationOnce(async (req: { input: string }) => { asked = (JSON.parse(req.input) as { presentation?: { datasets: unknown[] } }).presentation?.datasets.length ?? 0;
        return proposal({ action: "clarify", message: "57 porosi." }); });
    const { error, inputs } = await turn(script, "off");
    expect(error).toBeUndefined();
    expect(asked).toBe(1);
    expect(JSON.stringify(inputs.at(-1))).not.toContain("\"value\":60");
  });
});

describe("owner knowledge reaches the planner with its evidence per entry (owner_declared from storage metadata)", () => {
  it("a mixed group: each entry its own class; the source's own text, ref and edit time never reach the planner", async () => {
    m.tables.knowledge_entries = [
      { id: "k1", business_id: BUSINESS, title: "Dërgesa", body: "Dërgojmë brenda 2 ditëve.", intent_key: null, is_active: true, updated_at: "2026-12-10T10:00:00Z",
        source: { kind: "owner", capturedAt: "2026-12-01T10:00:00Z" }, owner_edited_at: null },
      { id: "k2", business_id: BUSINESS, title: "Kthimi", body: "Kthim brenda 14 ditëve.", intent_key: null, is_active: true, updated_at: "2026-12-10T10:00:00Z",
        source: { kind: "website", ref: "https://example.test/kushtet", evidence: "TEKST-I-FAQES-SE-WEBIT", capturedAt: "2026-11-27T10:00:00Z" }, owner_edited_at: null },
      { id: "k3", business_id: BUSINESS, title: "Pagesa", body: "Pagesa në dorëzim.", intent_key: null, is_active: true, updated_at: "2026-12-10T10:00:00Z",
        source: { kind: "instagram", evidence: "TEKST-I-INSTAGRAMIT", notFoundAt: "2026-12-07T03:00:00Z" }, owner_edited_at: "2026-12-08T10:00:00Z" },
      { id: "k4", business_id: BUSINESS, title: "Orari", body: "9–17.", intent_key: null, is_active: true, updated_at: "2026-12-10T10:00:00Z", source: null, owner_edited_at: null },
    ];
    const { error, inputs } = await turn(() => m.model.mockImplementationOnce(async () => proposal({ action: "clarify", message: "Po." })), "off");
    expect(error).toBeUndefined();
    const rows = ((inputs[0] as { data: { knowledge: { rows: Record<string, unknown>[] } } }).data.knowledge.rows);
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));
    expect(byId.k1).toMatchObject({ evidence: "owner_declared", origin: "owner" });
    expect(byId.k2).toMatchObject({ evidence: "source_declared", origin: "website" });
    expect(byId.k3).toMatchObject({ evidence: "owner_edited", origin: "instagram", stale: true });
    expect(byId.k4.evidence).toBeUndefined();
    for (const r of rows) { expect(r).not.toHaveProperty("source"); expect(r).not.toHaveProperty("owner_edited_at"); }
    const sent = JSON.stringify(inputs);
    for (const text of ["TEKST-I-FAQES-SE-WEBIT", "TEKST-I-INSTAGRAMIT", "example.test"]) expect(sent).not.toContain(text);
  });
});

describe("S2 follow-up · the offer marks a superseded reading (planner input; held for owner approval)", () => {
  it("an order that changed between reads: the first reading says supersededBy the second; the second says reading 2", async () => {
    const script = () => m.model.mockResolvedValueOnce(search("order_detail", { order_number: "123" }))
      .mockImplementationOnce(async () => { (m.tables.orders as Record<string, unknown>[])[0].total_amount = 5200; return search("order_detail", { order_id: ORDER }); })
      .mockImplementationOnce(async () => proposal({ action: "clarify", message: "Totali u ndryshua." }));
    const { error, inputs } = await turn(script, "off");
    expect(error).toBeUndefined();
    const offer = ((inputs.at(-1) as { presentation: { datasets: { id: string; reading?: number; supersededBy?: string }[] } }).presentation.datasets);
    const byId = Object.fromEntries(offer.map(d => [d.id, d]));
    expect(byId.order123_total.supersededBy).toBe("order123_total_r2");
    expect(byId.order123_total_r2.reading).toBe(2);
    expect(byId.order123_total_r2.supersededBy).toBeUndefined();
    // Unchanged datasets of the same order carry neither.
    expect(byId.order123_items.supersededBy).toBeUndefined();
    expect(byId.order123_items.reading).toBeUndefined();
  });
});

describe("S2 · a superseded reading is never presented as current (deterministic server label and standing)", () => {
  const changedOrder = (bind: (offer: { id: string }[]) => string) => () => m.model
    .mockImplementationOnce(async () => { (m.tables.orders as Record<string, unknown>[])[0].total_amount = 4500; return search("order_detail", { order_number: "123" }); })
    .mockImplementationOnce(async () => { (m.tables.orders as Record<string, unknown>[])[0].total_amount = 5200; return search("order_detail", { order_id: ORDER }); })
    .mockImplementationOnce(async (req: { input: string }) => {
      const offer = (JSON.parse(req.input) as { presentation: { datasets: { id: string }[] } }).presentation.datasets;
      return proposal({ action: "clarify", message: "Totali i porosisë.",
        presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["m"] }, { id: "m", type: "metric", data: bind(offer), delta: false }] } });
    });
  const answerLabel = (blocks: unknown[] | undefined) => {
    const surface = (blocks ?? []).find(b => (b as { type: string }).type === "surface" && (b as Surface).root === "root") as Surface;
    return Object.values(surface.data)[0].label;
  };

  it("the planner sees the earlier reading labelled, its facts superseded, and the latest reading current", async () => {
    const { error, inputs } = await turn(changedOrder(o => o.find(d => d.id === "order123_total_r2")!.id), "off");
    expect(error).toBeUndefined();
    const last = inputs.at(-1) as { presentation: { datasets: { id: string; label: string; supersededBy?: string }[] }; data: { searchResult: { facts: { standing: string }[] }; earlierSearchResults: { facts: { standing: string }[] }[] } };
    const byId = Object.fromEntries(last.presentation.datasets.map(d => [d.id, d]));
    expect(byId.order123_total.label).toMatch(/^Lexim i mëparshëm \(.+\) · /);
    expect(byId.order123_total_r2.label).not.toMatch(/Lexim i mëparshëm/);
    // The order's earlier facts are superseded; a record it links to (its conversation, another marker) is not.
    const earlier = last.data.earlierSearchResults[0].facts as { standing: string; cite?: string }[];
    const order = earlier[0].cite;
    expect(earlier.filter(f => f.cite === order).every(f => f.standing === "superseded")).toBe(true);
    expect(earlier.filter(f => f.cite !== order).every(f => f.standing !== "superseded")).toBe(true);
    expect(last.data.searchResult.facts.some(f => f.standing === "superseded")).toBe(false);
  });

  it("binding the earlier reading (a comparison) is allowed and always labelled; binding the latest is not labelled", async () => {
    const old = await turn(changedOrder(() => "order123_total"), "off");
    expect(old.error).toBeUndefined();
    expect(answerLabel(old.result!.blocks)).toMatch(/^Lexim i mëparshëm \(.+\) · /);
    expect(old.result!.message).toMatch(/Lexim i mëparshëm/);
    const now = await turn(changedOrder(() => "order123_total_r2"), "off");
    expect(answerLabel(now.result!.blocks)).not.toMatch(/Lexim i mëparshëm/);
  });

  it("progressive and final: the earlier reading may stream as it was read, the stored reply labels it earlier", async () => {
    const { error, result, units } = await turn(changedOrder(() => "order123_total_r2"), STAGE2A);
    expect(error).toBeUndefined();
    // While streaming, the first reading was the latest: it carries no earlier-reading label then.
    const first = units.find(u => "order123_total" in u.surface.data);
    if (first) expect(first.surface.data.order123_total.label).not.toMatch(/Lexim i mëparshëm/);
    // In the stored reply, wherever the earlier reading appears, it is labelled.
    for (const block of result!.blocks ?? []) {
      const data = (block as Surface).data ?? {};
      if ("order123_total" in data) expect(data.order123_total.label).toMatch(/^Lexim i mëparshëm/);
      if ("order123_total_r2" in data) expect(data.order123_total_r2.label).not.toMatch(/Lexim i mëparshëm/);
    }
  });
});
