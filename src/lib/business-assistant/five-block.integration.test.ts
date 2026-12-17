import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P0-4 (Desktop's R4, docs/research/assistant-five-block-reply-omission.md): a clarify answer that assembles five blocks
 * (two product result tables, its surface, the currency parts, the Sources) on the real planner and finish path. Only
 * the model, the database, the analytics function and the product result tables (search-blocks.ts, which needs a full
 * product setup) are stand-ins; readers, composition, citations, currency parts, finish, formatOwnerReply, the stored
 * block bounds and the Stage 1 section are the real code.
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
/** The two result tables a grouped product search stores (group table, product table), for any product result. */
vi.mock("./search-blocks", () => ({ searchBlocks: (result: Record<string, unknown>) => result && !("asOf" in result) ? [
  { type: "table", version: 1, title: "Produktet sipas statusit", total: 1, partial: false, columns: [{ key: "status", label: "Statusi" }, { key: "n", label: "Produkte", numeric: true }],
    rows: [{ cells: { status: "Aktiv", n: "3" } }] },
  { type: "table", version: 1, title: "Produktet", total: 1, partial: false, columns: [{ key: "name", label: "Emri" }], rows: [{ cells: { name: "Fustan liri" } }] },
] : [] }));

import { planRequest } from "./service";
import { readDataSession, type ReadDataSession } from "./read-data";
import { MAX_BLOCKS, PREFERRED_BLOCKS, parseBlocks, storableBlocks, blockText } from "./blocks";
import type { Access } from "./ticket";
import type { Surface } from "@/lib/presentation/protocol";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const accessWith = (data?: ReadDataSession): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge", "products"], catalogSource: "internal",
  session: { slug: "biz", request, ...(data ? { data } : {}) } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => proposal({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
type Input = { presentation?: { datasets: { id: string; shape: string; currency?: string; partsWith?: string[] }[] } } & Record<string, unknown>;
const rpc = (totals: { currency: string | null; value: number }[]) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z",
  countedUntil: "2026-12-16T12:00:00Z", generatedAt: "2026-12-16T12:00:00Z", totals: totals.map(t => ({ ...t, n: 1, total: 1 })), pending: null, excluded: null,
  gaps: {}, groups: null, groupCounts: null });
/** The answer binds the orders count only (a metric), with prose or without; the value reading stays unbound. */
const compose = (prose: boolean) => async (req: { input: string }) => {
  const input = JSON.parse(req.input) as Input;
  // The count: the one scalar of the offer that is not a part of a result split by currency.
  const count = input.presentation!.datasets.find(d => d.shape === "scalar" && !d.currency && !d.partsWith)!.id;
  return proposal({ action: "clarify", message: "Porositë këtë muaj janë 57; vlera dhe produktet u lexuan gjithashtu.",
    presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: [...(prose ? ["p"] : []), "m"] },
      ...(prose ? [{ id: "p", type: "prose", text: "Porositë e këtij muaji, me vlerën sipas monedhës më poshtë." }] : []),
      { id: "m", type: "metric", data: count, delta: false }] } });
};
/** value (two currencies) → count → product search (two result tables) → the answer. */
const fiveBlocks = (prose: boolean) => () => m.model
  .mockResolvedValueOnce(search("analytics", { metric: "orders.value", period: "this_month" }))
  .mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
  .mockResolvedValueOnce(search("product", { query: "fustan" }))
  .mockImplementationOnce(compose(prose));

async function turn(script: () => void, data?: ReadDataSession) {
  m.model.mockReset(); m.events.mockClear();
  script();
  let result: Awaited<ReturnType<typeof planRequest>> | undefined, error: unknown;
  try { result = await planRequest(accessWith(data), "Si shkuan porositë, vlera dhe fustanet këtë muaj?", []); } catch (e) { error = e; }
  return { result, error, calls: m.model.mock.calls.length };
}
const titles = (blocks: unknown[] | undefined) => (blocks ?? []).map(b => {
  const block = b as { type: string; title?: string; root?: string };
  return block.type === "surface" ? `surface:${block.root}` : `${block.type}:${block.title}`;
});

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: false,
    attention_understanding: true, proactive_actions: true, learning_reflection: false },
  products: [{ id: "77777777-7777-4777-8777-777777777701", business_id: BUSINESS, name: "Fustan liri", status: "active", price: 4500, currency: "ALL" }] };
  m.analytics = { "orders.value": rpc([{ currency: "EUR", value: 363 }, { currency: "ALL", value: 56950 }]), "orders.count": rpc([{ currency: null, value: 57 }]) };
  m.loadAttention.mockResolvedValue({ items: [], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: false });
  m.loadLearning.mockResolvedValue({ enabled: false });
});

describe("R4 · five assembled blocks (characterization of the cut, kept as the reason for P0-4)", () => {
  it("with the 5-block migration: five blocks are stored whole (the Sources last); a sixth would be cut", () => {
    const block = (title: string) => ({ type: "metrics", version: 1, title, items: [{ label: title, value: 1 }] });
    const five = ["Tabela e grupeve", "Tabela e produkteve", "Sipërfaqja", "Vlerat sipas monedhës", "Burimet"].map(block);
    expect(MAX_BLOCKS).toBe(5);
    expect(storableBlocks(five)).toEqual(five);
    expect(parseBlocks([...five, block("E gjashta")]).map(b => (b as { title?: string }).title)).toEqual(five.map(b => b.title));
  });
});

describe("P0-4 · the Sources and every currency part are kept within four blocks", () => {
  for (const prose of [false, true]) it(`${prose ? "narrative" : "data-only"} surface: tables, surface (with the currency parts inside), Sources`, async () => {
    const { result, error, calls } = await turn(fiveBlocks(prose));
    expect(error).toBeUndefined();
    expect(calls).toBe(4);
    const blocks = result!.blocks!;
    expect(blocks.length).toBeLessThanOrEqual(MAX_BLOCKS);
    expect(titles(blocks)).toEqual(["table:Produktet sipas statusit", "table:Produktet", expect.stringMatching(/^surface:/), expect.stringMatching(/^metrics:Burimet/)]);
    // Every currency part: its own dataset in the surface, under the currency block's own title and note.
    const surface = blocks[2] as Surface;
    const values = Object.values(surface.data).filter(d => d.shape === "scalar" && d.unit === "money");
    expect(values.map(d => (d as { currency?: string }).currency).sort()).toEqual(["ALL", "EUR"]);
    expect(surface.components.some(c => c.type === "section" && c.heading === "Vlerat sipas monedhës · Monedhat mbahen veç dhe nuk mblidhen.")).toBe(true);
    // The stored text (history, copy) holds the Sources and both currency values.
    const text = result!.message;
    expect(text).toContain("Burimet");
    expect(text).toMatch(/363/);
    expect(text).toMatch(/56[\s  .,]?950/);
    // Nothing of the model's own composition was removed: its metric still binds the count.
    expect(surface.components.some(c => c.id === "m" && c.type === "metric")).toBe(true);
    expect(m.writes).toEqual([]);
  });

  it("four blocks or fewer: exactly today's reply (the currency parts stay their own block)", async () => {
    const script = () => m.model
      .mockResolvedValueOnce(search("analytics", { metric: "orders.value", period: "this_month" }))
      .mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
      .mockImplementationOnce(compose(false));
    const { result } = await turn(script);
    expect(titles(result!.blocks)).toEqual([expect.stringMatching(/^surface:/), "metrics:Vlerat sipas monedhës", expect.stringMatching(/^metrics:Burimet/)]);
  });

  it("with the Stage 1 switch on: the answer's four blocks are kept, the section yields (never an answer block)", async () => {
    const off = await turn(fiveBlocks(false));
    const on = await turn(fiveBlocks(false), readDataSession(true, "sq"));
    expect(on.result!.message).toBe(off.result!.message);
    expect(on.result!.blocks).toEqual(off.result!.blocks);
  });

  it("the stored text is the text of exactly the stored blocks", async () => {
    const { result } = await turn(fiveBlocks(false));
    for (const block of result!.blocks!) for (const line of blockText(block).split("\n").filter(Boolean).slice(0, 2)) expect(result!.message).toContain(line);
  });
});

describe("P0-4 residual · when the fold steps back, the currency parts and the Sources become one block", () => {
  /** The value reading is incomplete (orders without a value), so the fold declines (review #2). */
  const incomplete = () => { m.analytics["orders.value"] = { ...rpc([{ currency: "EUR", value: 363 }, { currency: "ALL", value: 56950 }]), gaps: { ordersWithoutValue: 2 } }; };

  it("before: the fold declines on an incomplete reading; after: four blocks, the Sources kept, every value and the incomplete note kept", async () => {
    incomplete();
    const { result, error } = await turn(fiveBlocks(false));
    expect(error).toBeUndefined();
    const blocks = result!.blocks!;
    // Values and Sources fit one block whole: merged, the reply stays at the composed four blocks.
    expect(blocks.length).toBe(PREFERRED_BLOCKS);
    expect(titles(blocks)).toEqual(["table:Produktet sipas statusit", "table:Produktet", expect.stringMatching(/^surface:/),
      expect.stringMatching(/^metrics:Vlerat sipas monedhës · Burimet/)]);
    const merged = blocks[3] as { items: { label: string; note?: string; href?: string }[]; note?: string };
    // Values first (each currency apart, never summed), then the numbered Sources with their links.
    expect(merged.items.slice(0, 2).map(i => i.label.split(" · ").at(-1)).sort()).toEqual(["ALL", "EUR"]);
    expect(merged.items.slice(2).every(i => /^\d+\. /.test(i.label) && i.href)).toBe(true);
    expect(merged.note).toContain("Të dhëna të paplota");
    const text = result!.message;
    expect(text).toContain("Burimet");
    expect(text).toMatch(/363/);
    expect(text).toMatch(/56[\s  .,]?950/);
    // The stored blocks round-trip unchanged (an old client's parseBlocks keeps all four).
    expect(parseBlocks(result!.blocks)).toEqual(result!.blocks);
    expect(m.writes).toEqual([]);
  });

  // Seven currencies and the count fill the offer (8 datasets); eight values in one block is covered in sources-capped.test.ts.
  it("seven currencies, incomplete, every read cited (twice for one): the 5th block keeps every Source whole; every [n] is one", async () => {
    const codes = ["ALL", "EUR", "USD", "GBP", "CHF", "MKD", "RSD"];
    m.analytics["orders.value"] = { ...rpc(codes.map((currency, i) => ({ currency, value: 100 + i }))), gaps: { ordersWithoutValue: 2 } };
    // The answer cites every marker its reads carry, the first one twice (a repeated citation).
    const cited = (prose: boolean) => async (req: { input: string }) => {
      const markers = [...new Set([...req.input.matchAll(/"cite":"(c\d+)"/g)].map(x => x[1]))];
      const reply = await compose(prose)(req);
      const out = JSON.parse(reply.output_text);
      out.message = `Porositë këtë muaj janë 57 [${markers[0]}]; vlera sipas monedhës u lexua ${markers.map(c => `[${c}]`).join(" ")}, si edhe [${markers[0]}].`;
      return { ...reply, output_text: JSON.stringify(out) };
    };
    const { result, error } = await turn(() => m.model
      .mockResolvedValueOnce(search("analytics", { metric: "orders.value", period: "this_month" }))
      .mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
      .mockResolvedValueOnce(search("product", { query: "fustan" }))
      .mockImplementationOnce(cited(false)));
    expect(error).toBeUndefined();
    const blocks = result!.blocks!;
    // Seven values and the Sources do not fit one block: a 5th block keeps the Sources whole (links and classes), not capped.
    expect(blocks.length).toBe(MAX_BLOCKS);
    expect(titles(blocks)).toEqual(["table:Produktet sipas statusit", "table:Produktet", expect.stringMatching(/^surface:/),
      "metrics:Vlerat sipas monedhës", expect.stringMatching(/^metrics:Burimet/)]);
    const values = blocks[3] as { items: { label: string }[] };
    expect(values.items.map(i => i.label.split(" · ").at(-1)).sort()).toEqual([...codes].sort());
    const sources = blocks[4] as { items: { label: string; href?: string; note?: string }[]; note?: string };
    expect(sources.items.every(i => /^\d+\. /.test(i.label) && i.note)).toBe(true);
    expect(sources.note ?? "").not.toMatch(/Pa vend/);
    // The invariant: each number the text cites is an item of the Sources block.
    const numbers = [...new Set([...result!.message.matchAll(/\[(\d+)\]/g)].map(x => +x[1]))];
    expect(numbers.length).toBeGreaterThan(0);
    const shown = new Set(sources.items.map(i => +/^(\d+)\. /.exec(i.label)![1]));
    for (const n of numbers) expect(shown.has(n), `[${n}]`).toBe(true);
    // The stored text (history, copy, mobile) holds every block's text, the Sources too.
    for (const block of blocks) for (const line of blockText(block).split("\n").filter(Boolean).slice(0, 2)) expect(result!.message).toContain(line);
    expect(parseBlocks(blocks)).toEqual(blocks);
  });

  it("with the Stage 1 switch on: the same four blocks; the merged values count as shown, so they are never repeated in a section", async () => {
    incomplete();
    const off = await turn(fiveBlocks(false));
    incomplete();
    const on = await turn(fiveBlocks(false), readDataSession(true, "sq"));
    expect(on.result!.blocks).toEqual(off.result!.blocks);
    expect(on.result!.message).toBe(off.result!.message);
  });
});

describe("P0-4 guard on a P0-3 partial reply (no surface; four blocks at most today, not a reproduction)", () => {
  it("value read, a product search with two tables, then three contract refusals: every block of the partial reply is kept with its Sources", async () => {
    const refused = (metric: string) => search("analytics", { metric, period: "this_month", group_by: "product" });
    const script = () => m.model
      .mockResolvedValueOnce(search("analytics", { metric: "orders.value", period: "this_month" }))
      .mockResolvedValueOnce(search("product", { query: "fustan" }))
      .mockResolvedValueOnce(refused("orders.value")).mockResolvedValueOnce(refused("orders.count")).mockResolvedValueOnce(refused("orders.value"));
    const { result, error } = await turn(script);
    expect(error).toBeUndefined();
    expect(result!.blocks!.length).toBeLessThanOrEqual(MAX_BLOCKS);
    expect(titles(result!.blocks).some(t => t.includes("Burimet"))).toBe(true);
    expect(result!.message).toMatch(/363/);
    expect(parseBlocks(result!.blocks)).toEqual(result!.blocks);
  });
});
