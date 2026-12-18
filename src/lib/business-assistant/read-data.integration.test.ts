import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Progressive Verified Data, Stage 1, on the real planner path (harness of analytical-completeness.fixtures.integration
 * .test.ts: readProposal, runSearch, the analytics reader, composition, citations and finish are the real code; only the
 * model, the database and the analytics function are stand-ins). Each case runs the same scripted turn with the switch
 * off and on, so what the switch changes is exactly what the assertions name.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const m = vi.hoisted(() => ({
  model: vi.fn(), events: vi.fn(), writes: [] as string[], tables: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>,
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
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => null }));

import { PARTIAL_FROM_READINGS, planRequest } from "./service";
import { readDataSession, type ReadDataSession } from "./read-data";
import { readStoredSurface } from "@/lib/presentation/validate";
import type { Access } from "./ticket";
import type { Surface } from "@/lib/presentation/protocol";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const accessWith = (data?: ReadDataSession): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal",
  session: { slug: "biz", request, ...(data ? { data } : {}) } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => proposal({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
type Input = { presentation?: { datasets: { id: string }[] } } & Record<string, unknown>;
/** The answer: binds the first offered dataset only, so the second reading is read but not shown. */
const composeFirst = async (req: { input: string }) => {
  const input = JSON.parse(req.input) as Input;
  const first = input.presentation!.datasets[0].id;
  return proposal({ action: "clarify", message: "Porositë këtë muaj janë 57; njësitë sipas produktit u lexuan gjithashtu.",
    presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["m"] }, { id: "m", type: "metric", data: first, delta: false }] } });
};
const rpc = (totals: number, groups: { key: string; label: string; value: number }[] | null) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z",
  countedUntil: "2026-12-16T12:00:00Z", generatedAt: "2026-12-16T12:00:00Z", totals: [{ currency: null, n: totals, total: totals, value: totals }], pending: null, excluded: null,
  gaps: {}, groups: groups?.map(g => ({ ...g, currency: null, n: g.value, total: g.value })) ?? null, groupCounts: groups ? { "": groups.length } : null });
const twoReads = () => m.model.mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
  .mockResolvedValueOnce(search("analytics", { metric: "items.units", period: "this_month", group_by: "product" }));
/** Every model request's input, without the wall clock (`now` is read from the real clock at each call). */
const inputs = () => m.model.mock.calls.map(([req]) => { const { now: _now, ...rest } = JSON.parse(req.input); void _now; return rest; });
const readDataEvents = () => m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.read_data");

/** One scripted turn, with the switch off (no session data) or on (streamed: units are captured as enqueued). */
async function turn(script: () => void, on: boolean, emit: "capture" | "throw" | "none" = "capture") {
  m.model.mockReset(); m.events.mockClear();
  script();
  const units: { unit: string; surface: Surface }[] = [];
  const data = on ? readDataSession(true, "sq") : undefined;
  if (data && emit !== "none") data.emit = (unit, surface) => { if (emit === "throw") throw new Error("transport"); units.push({ unit, surface }); return true; };
  let result: Awaited<ReturnType<typeof planRequest>> | undefined, error: unknown;
  try { result = await planRequest(accessWith(data), "Si shkuan porositë këtë muaj?", []); } catch (e) { error = e; }
  return { result, error, units, data, inputs: inputs(), calls: m.model.mock.calls.length, events: readDataEvents() };
}

// The evidence carries read times (asOf): one fixed clock, so two runs of the same turn give the same model input.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: false,
    attention_understanding: true, proactive_actions: true, learning_reflection: false } };
  m.analytics = { "orders.count": rpc(57, null), "items.units": rpc(75, [{ key: "77777777-7777-4777-8777-777777777701", label: "Product A", value: 61 }, { key: "77777777-7777-4777-8777-777777777702", label: "Product B", value: 14 }]) };
  m.loadAttention.mockResolvedValue({ items: [], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: false });
  m.loadLearning.mockResolvedValue({ enabled: false });
});

describe("switch-off parity and the answer kept exactly", () => {
  it("same model requests and inputs, same message, the answer's blocks unchanged; on adds only the trailing section", async () => {
    const off = await turn(() => twoReads().mockImplementationOnce(composeFirst), false);
    const on = await turn(() => twoReads().mockImplementationOnce(composeFirst), true);
    expect(off.error ?? on.error).toBeUndefined();
    // No model call, prompt, offer or evidence changes: the planner sees exactly the same requests.
    expect(on.calls).toBe(off.calls);
    expect(on.inputs).toEqual(off.inputs);
    expect(on.result!.message).toBe(off.result!.message);
    const offBlocks = off.result!.blocks!, onBlocks = on.result!.blocks!;
    expect(onBlocks.slice(0, -1)).toEqual(offBlocks);
    const section = onBlocks.at(-1) as Surface;
    expect(section).toMatchObject({ type: "surface", root: "read_data" });
    expect(section.components[0]).toMatchObject({ type: "section", heading: "Të dhëna shtesë të lexuara", collapsed: true });
    // Read but not shown: the second reading's datasets, never the one the answer binds.
    const answerSurface = offBlocks.find(b => b.type === "surface") as Surface;
    expect(Object.keys(section.data).some(id => id in answerSurface.data)).toBe(false);
    expect(Object.keys(section.data).length).toBeGreaterThan(0);
    expect(readStoredSurface(section).ok).toBe(true);
    // No database write and no extra read on either path (writes are refused by the stand-in).
    expect(m.writes).toEqual([]);
  });

  it("live units: one per analytics reading, after the read, valid for this business; dispositions reconcile them", async () => {
    const on = await turn(() => twoReads().mockImplementationOnce(composeFirst), true);
    expect(on.units).toHaveLength(2);
    for (const u of on.units) {
      expect(readStoredSurface(u.surface).ok).toBe(true);
      expect(Object.values(u.surface.data).every(d => d.provenance.businessId === BUSINESS && d.provenance.reader === "assistant.reader.analytics")).toBe(true);
      expect(JSON.stringify(u.surface)).not.toMatch(/"(prose|queries|adjust|calculator|form)"/);
    }
    expect(on.data!.transport).toMatchObject({ attempted: 2, invalid: 0, enqueued: 2, dropped: 0 });
    expect(on.data!.collected).toBe(2);
    expect(Object.values(on.data!.dispositions!).sort()).toEqual(["bound", "sectioned"]);
    expect(Object.keys(on.data!.dispositions!).sort()).toEqual(on.units.map(u => u.unit).sort());
    expect(on.events).toEqual([expect.objectContaining({ capability: "assistant.read_data", point: "sectioned", reason: expect.stringMatching(/^b:1:s:1:nr:0:bytes:\d+$/) })]);
  });

  it("a JSON request under the switch stores the same reply as a streamed one (the section does not depend on the transport)", async () => {
    const streamed = await turn(() => twoReads().mockImplementationOnce(composeFirst), true, "capture");
    const json = await turn(() => twoReads().mockImplementationOnce(composeFirst), true, "none");
    expect(json.units).toEqual([]);
    expect(json.data!.transport.attempted).toBe(0);
    expect(json.result).toEqual(streamed.result);
  });

  it("a transport that throws never changes the turn", async () => {
    const capture = await turn(() => twoReads().mockImplementationOnce(composeFirst), true, "capture");
    const broken = await turn(() => twoReads().mockImplementationOnce(composeFirst), true, "throw");
    expect(broken.result).toEqual(capture.result);
    expect(broken.data!.transport).toMatchObject({ attempted: 2, enqueued: 0, dropped: 2 });
  });

  it("an answer that shows no data keeps its message; every reading is in the section", async () => {
    const plain = async () => proposal({ action: "clarify", message: "Porositë këtë muaj janë 57." });
    const off = await turn(() => twoReads().mockImplementationOnce(plain), false);
    const on = await turn(() => twoReads().mockImplementationOnce(plain), true);
    expect(on.result!.message).toBe(off.result!.message);
    // No visual of its own: the readings stay open in the answer's place, after its text and before its Sources.
    const blocks = on.result!.blocks!, at = blocks.findIndex(b => b.type === "surface" && (b as Surface).root === "read_data");
    expect(blocks.filter((_, i) => i !== at)).toEqual(off.result!.blocks ?? []);
    expect(blocks.slice(at + 1).every(b => b.type === "metrics")).toBe(true);
    expect((blocks[at] as Surface).components[0]).not.toHaveProperty("collapsed");
    expect(Object.values(on.data!.dispositions!)).toEqual(["sectioned", "sectioned"]);
  });
});

describe("a reading the currency block shows is never repeated in the section (review F1)", () => {
  /** The review's reproduction: one `orders.value` reading split by currency (EUR 363, ALL 56 950), never summed. */
  const money = () => ({ ...rpc(0, null), totals: [{ currency: "EUR", n: 4, total: 4, value: 363 }, { currency: "ALL", n: 9, total: 9, value: 56950 }] });
  const value = () => m.model.mockResolvedValueOnce(search("analytics", { metric: "orders.value", period: "this_month" }));
  const plain = async () => proposal({ action: "clarify", message: "Vlera e porosive këtë muaj, sipas monedhës." });

  it("a text-only answer: the reply is byte-identical to off, the reading is bound, no section", async () => {
    m.analytics["orders.value"] = money();
    const off = await turn(() => value().mockImplementationOnce(plain), false);
    const on = await turn(() => value().mockImplementationOnce(plain), true);
    expect(off.error ?? on.error).toBeUndefined();
    expect(off.result!.blocks!.map(b => b.type === "metrics" ? b.title : b.type)).toEqual(["Vlerat sipas monedhës", "Burimet e lexuara"]);
    expect(JSON.stringify(on.result)).toBe(JSON.stringify(off.result));
    // Atomic: the live unit carried both currency parts, and its identity is those two dataset ids.
    expect(on.units).toHaveLength(1);
    expect(Object.values(on.units[0].surface.data).map(d => d.provenance.businessId)).toEqual([BUSINESS, BUSINESS]);
    expect(Object.keys(on.units[0].surface.data)).toHaveLength(2);
    expect(on.data!.dispositions).toEqual({ [on.units[0].unit]: "bound" });
    expect(on.events).toEqual([expect.objectContaining({ point: "not_sectioned", reason: "b:1:s:0:nr:0:bytes:0" })]);
  });

  it("with another reading the answer does not show: only that one is sectioned", async () => {
    m.analytics["orders.value"] = money();
    const script = () => value().mockResolvedValueOnce(search("analytics", { metric: "items.units", period: "this_month", group_by: "product" })).mockImplementationOnce(plain);
    const off = await turn(script, false), on = await turn(script, true);
    expect(on.result!.message).toBe(off.result!.message);
    const blocks = on.result!.blocks!, at = blocks.findIndex(b => b.type === "surface" && (b as Surface).root === "read_data");
    expect(blocks.filter((_, i) => i !== at)).toEqual(off.result!.blocks);
    const [moneyUnit, unitsUnit] = on.units.map(u => u.unit);
    expect(on.data!.dispositions).toEqual({ [moneyUnit]: "bound", [unitsUnit]: "sectioned" });
    const section = blocks[at] as Surface;
    expect(Object.keys(section.data).sort().join(",")).toBe(unitsUnit);
  });
});

describe("non-answer outcomes keep nothing", () => {
  const orders = () => search("analytics", { metric: "orders.count", period: "this_month" });
  /** A search whose arguments break the reader's contract: repaired, nothing read. */
  const refused = () => search("analytics", { metric: "not.a.metric", period: "this_month" });
  /** Three distinct reads (searches are not repairs); a repeated search is a repair, and a turn allows two. */
  const threeReads = () => m.model.mockResolvedValueOnce(orders())
    .mockResolvedValueOnce(search("analytics", { metric: "items.units", period: "this_month", group_by: "product" }))
    .mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "last_month" }));

  // P0-3 (partial-recovery.test.ts): a planner that gives up after reading replies with what was read (Sources, currency
  // parts), the same with the switch on or off; the Stage 1 section is never part of it, so no disposition is recorded.
  it("attempts exhausted after reads: the partial reply, the same on and off; no section, no dispositions; live units not retained", async () => {
    const script = () => { threeReads(); m.model.mockResolvedValueOnce(orders()).mockResolvedValueOnce(orders()); };
    const on = await turn(script, true), off = await turn(script, false);
    expect(on.calls).toBe(5);
    expect(on.error).toBeUndefined();
    expect(on.result).toEqual(off.result);
    expect(on.result!.message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect(on.result!.blocks?.some(b => b.type === "surface")).toBe(false);
    expect(on.units).toHaveLength(3);
    expect(on.data!.collected).toBe(3);
    expect(on.data!.dispositions).toBeUndefined(); // the route counts all three as not retained (b:0:s:0:nr:3)
    expect(on.events).toEqual([]);
  });

  it("a read on the last attempt: collected and sent live, carried by no model request, no section stored", async () => {
    const script = () => { m.model.mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused()); threeReads(); };
    const on = await turn(script, true);
    expect(on.calls).toBe(5);
    expect(on.error).toBeUndefined();
    expect(on.units).toHaveLength(3); // the third read ran on attempt 5: no later request carried it
    expect(on.result!.message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect(on.result!.blocks?.some(b => b.type === "surface")).toBe(false);
    expect(on.data!.dispositions).toBeUndefined();
  });

  it("repairs exhausted after a read: the partial reply (P0-3), no section, no dispositions", async () => {
    const on = await turn(() => m.model.mockResolvedValue(orders()), true);
    expect(on.error).toBeUndefined();
    expect(on.result!.message.startsWith(PARTIAL_FROM_READINGS)).toBe(true);
    expect(on.result!.blocks?.some(b => b.type === "surface")).toBe(false);
    expect(on.units).toHaveLength(1);
    expect(on.data!.dispositions).toBeUndefined();
  });

  it("a provider failure after a read is today's error; no reply, no dispositions", async () => {
    const on = await turn(() => m.model.mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
      .mockResolvedValueOnce({ status: "failed", output_text: "", usage: { input_tokens: 1, output_tokens: 0 } }), true);
    expect(on.error).toBeInstanceOf(Error);
    expect(on.units).toHaveLength(1);
    expect(on.data!.dispositions).toBeUndefined();
  });
});

describe("outside Stage 1", () => {
  it("composed answers off for the business: nothing sent, nothing stored, the reply as off", async () => {
    (m.tables.businesses as Record<string, unknown>).assistant_surfaces = false;
    const off = await turn(() => twoReads().mockImplementationOnce(async () => proposal({ action: "clarify", message: "57." })), false);
    const on = await turn(() => twoReads().mockImplementationOnce(async () => proposal({ action: "clarify", message: "57." })), true);
    expect(on.result).toEqual(off.result);
    expect(on.units).toEqual([]);
    expect(on.data!.collected).toBe(0);
  });

  it("other readers (discovery, follow-up) are never units in Stage 1", async () => {
    m.loadFindings.mockResolvedValue({ enabled: true, canRate: true, latestRun: { status: "completed", finishedAt: "2026-12-14T04:30:00Z", window: {}, customers: 30 }, findings: [] });
    const on = await turn(() => m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(proposal({ action: "clarify", message: "Asgjë e re." })), true);
    expect(on.units).toEqual([]);
    expect(on.data!.collected).toBe(0);
  });
});
