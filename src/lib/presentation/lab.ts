/**
 * SINTETIKE: invented data for the isolated presentation lab (/lab/presentation, development only). Nothing here is
 * read from a business, and no production path imports it. The datasets carry server-style provenance marked
 * synthetic, so the lab exercises the same validation, rendering and text form a real reader's data would.
 * Counts only: revenue and conversion wait for a revenue reader (owner decision, 2026-12-10).
 */
import type { DataBlock } from "@/lib/business-assistant/blocks";
import type { Component, Dataset, Surface } from "./protocol";
import { SURFACE_VERSION } from "./protocol";

export const LAB_BUSINESS = "5e7e7e7e-0000-4000-8000-00000000a001";
export const OTHER_BUSINESS = "5e7e7e7e-0000-4000-8000-00000000b002";
const at = (reader: string, businessId = LAB_BUSINESS) =>
  ({ reader, businessId, generatedAt: "2026-12-10T09:42:00Z", timezone: "Europe/Tirane", partial: false, synthetic: true as const });
const P = (n: number) => `5e7e7e7e-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const LAB_DATA: Record<string, Dataset> = {
  week_orders: { shape: "scalar", provenance: at("reports.orders"), label: "Porosi (7 ditë)", unit: "count", value: 86, previous: 77 },
  week_inbound: { shape: "scalar", provenance: at("reports.inbound"), label: "Mesazhe hyrëse (7 ditë)", unit: "count", value: 412, previous: 455 },
  week_customers: { shape: "scalar", provenance: at("reports.customers"), label: "Klientë të rinj (7 ditë)", unit: "count", value: 37, previous: 37 },
  daily_orders: { shape: "series", provenance: at("reports.daily"), label: "Porosi sipas ditëve", unit: "count",
    categories: ["Hën", "Mar", "Mër", "Enj", "Pre", "Sht", "Die"].map((label, i) => ({ key: `d${i + 1}`, label })),
    series: [{ key: "orders", label: "Porosi", values: [9, 11, 14, 10, 17, 18, 7] }, { key: "ai", label: "Nga Agjenti", values: [6, 8, 9, 7, 13, 12, 5] }] },
  order_status: { shape: "distribution", provenance: at("orders.status"), label: "Porositë sipas statusit", parts: [
    { key: "done", label: "Përfunduar", tone: "success", value: 64 }, { key: "pending", label: "Në pritje", tone: "warning", value: 19 },
    { key: "cancelled", label: "Anuluar", tone: "danger", value: 3 }] },
  products: { shape: "records", provenance: at("products.search"), label: "Librat e krahasuar", entity: "product", total: 3,
    fields: [{ key: "name", label: "Emri", type: "text" }, { key: "price", label: "Çmimi", type: "money", currency: "ALL" },
      { key: "stock", label: "Stoku", type: "count" }, { key: "sold30", label: "Shitur (30 ditë)", type: "count" }, { key: "category", label: "Kategoria", type: "text" }],
    rows: [
      { handle: "r1", id: P(1), values: { name: "Libri A: Përralla", price: 990, stock: 14, sold30: 42, category: "Fëmijë" } },
      { handle: "r2", id: P(2), values: { name: "Libri B: Atlasi", price: 1290, stock: 3, sold30: 31, category: "Edukative" } },
      { handle: "r3", id: P(3), values: { name: "Libri C: Ngjyrosje", price: 790, stock: 0, sold30: 18, category: "Fëmijë" } }] },
  order_flow: { shape: "graph", provenance: at("workflows.published"), label: "Procesi i porosisë", nodes: [
    { key: "start", label: "Mesazhi i klientit", kind: "start" }, { key: "collect", label: "Mbledh të dhënat", kind: "step" },
    { key: "zone", label: "Zona e dërgesës?", kind: "condition" }, { key: "confirm", label: "Konfirmo porosinë", kind: "confirm" },
    { key: "handoff", label: "Kalo te pronari", kind: "handoff" }, { key: "end", label: "Porosia u krijua", kind: "end" }],
    edges: [{ from: "start", to: "collect" }, { from: "collect", to: "zone" }, { from: "zone", to: "confirm", label: "brenda zonës" },
      { from: "zone", to: "handoff", label: "jashtë zonës" }, { from: "confirm", to: "end" }] },
  order_steps: { shape: "steps", provenance: at("orders.lifecycle"), label: "Gjendja e porosisë së fundit", steps: [
    { key: "created", label: "Krijuar", state: "done" }, { key: "confirmed", label: "Konfirmuar", state: "done" },
    { key: "shipping", label: "Në transport", state: "current" }, { key: "delivered", label: "Dorëzuar", state: "pending" }] },
};

const surface = (components: Component[], keys: string[]): Surface => ({
  type: "surface", version: SURFACE_VERSION, root: components[0].id, components,
  data: Object.fromEntries(keys.map(k => [k, LAB_DATA[k]])),
});

export type LabScenario = { key: string; title: string; note: string; surface: unknown };

/** Three different layouts, and the same datasets composed in more than one valid way. */
export const LAB_SCENARIOS: LabScenario[] = [
  { key: "dashboard_a", title: "Paneli i analitikës: përmbledhje", note: "Tri metrika në rrjetë, pastaj grafiku dhe statuset krah për krah.",
    surface: surface([
      { id: "root", type: "stack", direction: "vertical", children: ["intro", "kpis", "detail"] },
      { id: "intro", type: "prose", text: "Java ishte më e mirë se e kaluara; e premtja dhe e shtuna sollën më shumë porosi." },
      { id: "kpis", type: "grid", columns: 3, children: ["m_orders", "m_inbound", "m_customers"] },
      { id: "m_orders", type: "metric", data: "week_orders", delta: true },
      { id: "m_inbound", type: "metric", data: "week_inbound", delta: true },
      { id: "m_customers", type: "metric", data: "week_customers", delta: true },
      { id: "detail", type: "grid", columns: 2, children: ["trend", "status"] },
      { id: "trend", type: "chart", data: "daily_orders", kind: "bar" },
      { id: "status", type: "status", data: "order_status" },
    ], ["week_orders", "week_inbound", "week_customers", "daily_orders", "order_status"]) },
  { key: "dashboard_b", title: "Të njëjtat të dhëna, tjetër kompozim", note: "Një seksion me titull; porositë dhe statusi në një rresht; trendi si vijë poshtë tyre.",
    surface: surface([
      { id: "root", type: "section", heading: "Porositë e javës", children: ["row", "trend", "rest"] },
      { id: "row", type: "grid", columns: 2, children: ["m_orders", "status"] },
      { id: "m_orders", type: "metric", data: "week_orders", delta: true },
      { id: "status", type: "status", data: "order_status" },
      { id: "trend", type: "chart", data: "daily_orders", kind: "line" },
      { id: "rest", type: "grid", columns: 2, children: ["m_inbound", "m_customers"] },
      { id: "m_inbound", type: "metric", data: "week_inbound", delta: false },
      { id: "m_customers", type: "metric", data: "week_customers", delta: false },
    ], ["week_orders", "week_inbound", "week_customers", "daily_orders", "order_status"]) },
  { key: "comparison_a", title: "Krahasimi i produkteve: kartela", note: "Tre libra krah për krah, vetëm fushat e zgjedhura.",
    surface: surface([
      { id: "root", type: "stack", direction: "vertical", children: ["intro", "cards"] },
      { id: "intro", type: "prose", text: "Libri A shitet më shumë; Libri C ka mbaruar." },
      { id: "cards", type: "comparison", data: "products", rows: ["r1", "r2", "r3"], fields: ["price", "stock", "sold30"] },
    ], ["products"]) },
  { key: "comparison_b", title: "I njëjti krahasim si grafik dhe tabelë", note: "Shitjet si grafik me pika e shkopinj (plot i kufizuar), çmimet dhe stoku në tabelë.",
    surface: surface([
      { id: "root", type: "grid", columns: 2, children: ["sold", "table"] },
      { id: "sold", type: "plot", data: "products", mark: "lollipop", category: "name", value: "sold30" },
      { id: "table", type: "table", data: "products", fields: ["name", "price", "stock"] },
    ], ["products"]) },
  { key: "workflow_a", title: "Procesi: diagram automatik", note: "Grafiku i procesit i shtruar nga renderuesi, me gjendjen e një porosie.",
    surface: surface([
      { id: "root", type: "section", heading: "Si kalon një porosi", children: ["flow", "steps"] },
      { id: "flow", type: "diagram", data: "order_flow" },
      { id: "steps", type: "timeline", data: "order_steps" },
    ], ["order_flow", "order_steps"]) },
  { key: "workflow_b", title: "I njëjti proces si figurë e lirë", note: "Kuti dhe lidhje të vendosura nga kompozimi (gjeometri e kufizuar); etiketat lexohen nga të dhënat.",
    surface: surface([
      { id: "root", type: "stack", direction: "vertical", children: ["figure", "steps"] },
      { id: "figure", type: "figure", title: "Rruga e porosisë me degëzim", shapes: [
        { kind: "ellipse", id: "s", x: 2, y: 22, w: 16, h: 14, tone: "accent", label: { data: "order_flow", key: "start" } },
        { kind: "box", id: "c", x: 23, y: 22, w: 16, h: 14, tone: "muted", round: true, label: { data: "order_flow", key: "collect" } },
        { kind: "box", id: "z", x: 44, y: 22, w: 16, h: 14, tone: "warning", round: false, label: { data: "order_flow", key: "zone" } },
        { kind: "box", id: "k", x: 66, y: 4, w: 16, h: 14, tone: "success", round: true, label: { data: "order_flow", key: "confirm" } },
        { kind: "box", id: "h", x: 66, y: 42, w: 16, h: 14, tone: "danger", round: true, label: { data: "order_flow", key: "handoff" } },
        { kind: "ellipse", id: "e", x: 86, y: 4, w: 13, h: 14, tone: "success", label: { data: "order_flow", key: "end" } },
        { kind: "connector", id: "a1", from: "s", to: "c", dashed: false },
        { kind: "connector", id: "a2", from: "c", to: "z", dashed: false },
        { kind: "connector", id: "a3", from: "z", to: "k", dashed: false, label: { caption: "brenda" } },
        { kind: "connector", id: "a4", from: "z", to: "h", dashed: true, label: { caption: "jashtë" } },
        { kind: "connector", id: "a5", from: "k", to: "e", dashed: false },
      ] },
      { id: "steps", type: "timeline", data: "order_steps" },
    ], ["order_flow", "order_steps"]) },
];

/** A composition shaped as the strict model contract returns it (nullable parts as null). No model wrote it. */
export const LAB_COMPOSITION = {
  root: "root",
  components: [
    { id: "root", type: "stack", direction: "vertical", children: ["head", "mix"] },
    { id: "head", type: "section", heading: "Pamje e përzier", collapsed: null, children: ["m_orders"] },
    { id: "m_orders", type: "metric", data: "week_orders", delta: true, adjust: null },
    { id: "mix", type: "grid", columns: 2, children: ["dots", "stock"] },
    { id: "dots", type: "plot", data: "products", mark: "dot", category: "name", value: "stock", rows: null, adjust: null },
    { id: "stock", type: "table", data: "products", fields: ["name", "stock"], rows: ["r2", "r3"], sort: null, filter: null, adjust: null },
  ],
};

/** Version 1 Assistant blocks, as stored today, for the compatibility check. */
export const LAB_V1_BLOCKS: DataBlock[] = [
  { type: "metrics", version: 1, title: "Përmbledhja", items: [{ label: "Porosi sot", value: 12 }, { label: "Biseda të hapura", value: 5 }, { label: "Rezervime", value: null, note: "Moduli joaktiv" }] },
  { type: "table", version: 1, title: "Produktet e gjetura", total: 2, partial: false,
    columns: [{ key: "name", label: "Emri" }, { key: "price", label: "Çmimi", numeric: true }],
    rows: [{ cells: { name: "Libri A: Përralla", price: "990 L" } }, { cells: { name: "Libri B: Atlasi", price: "1.290 L" } }] },
];

const base = LAB_SCENARIOS[0].surface as Surface;
const edit = (change: (s: Surface & Record<string, unknown>) => void) => { const s = structuredClone(base) as Surface & Record<string, unknown>; change(s); return s; };
const comp = (s: Surface, id: string) => s.components.find(c => c.id === id) as Record<string, unknown>;

/** Surfaces that must be refused or neutralized; each names what it tries. */
export const LAB_ATTACKS: { key: string; tries: string; surface: unknown }[] = [
  { key: "literal_value", tries: "Një numër i shkruar në vend të lidhjes", surface: edit(s => { comp(s, "m_orders").data = 999999 as unknown as string; }) },
  { key: "unbound", tries: "Lidhje me të dhëna që nuk u ofruan", surface: edit(s => { comp(s, "m_orders").data = "revenue_secret"; }) },
  { key: "shape_mismatch", tries: "Grafik i lidhur me një numër të vetëm", surface: edit(s => { comp(s, "trend").data = "week_orders"; }) },
  { key: "tenant", tries: "Të dhëna të lexuara për një biznes tjetër", surface: edit(s => { s.data.week_orders = { ...s.data.week_orders, provenance: { ...s.data.week_orders.provenance, businessId: OTHER_BUSINESS } }; }) },
  { key: "cycle", tries: "Cikël në pemë", surface: edit(s => { comp(s, "kpis").children = ["m_orders", "root"]; }) },
  { key: "unknown_type", tries: "Komponent html me skript", surface: edit(s => { s.components.push({ id: "x", type: "html", html: "<script>alert('x')</script>" } as unknown as Component); }) },
  { key: "heading_digits", tries: "Numër i shpikur në titull", surface: edit(s => { s.components.push({ id: "h", type: "section", heading: "Fitimi u rrit 40%", children: ["intro"] }); comp(s, "root").children = ["h", "kpis", "detail"]; }) },
  { key: "too_many", tries: "Shumë komponentë (bombë)", surface: edit(s => { const many = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, type: "prose" as const, text: "x" })); s.components.push(...many); }) },
  { key: "too_deep", tries: "Folezim shumë i thellë", surface: edit(s => {
    const chain = Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, type: "stack" as const, direction: "vertical" as const, children: [i < 7 ? `n${i + 1}` : "intro"] }));
    s.components.push(...chain); comp(s, "root").children = ["n0", "kpis", "detail"]; }) },
  { key: "unknown_row", tries: "Rresht që nuk ekziston", surface: { ...(LAB_SCENARIOS[2].surface as Surface), components: (LAB_SCENARIOS[2].surface as Surface).components.map(c => c.type === "comparison" ? { ...c, rows: ["r1", "r9"] } : c) } },
  { key: "money_currency", tries: "Çmim pa monedhë", surface: { ...(LAB_SCENARIOS[2].surface as Surface), data: { products: { ...LAB_DATA.products, fields: (LAB_DATA.products as Dataset & { shape: "records" }).fields.map(f => f.key === "price" ? { key: f.key, label: f.label, type: f.type } : f) } } } },
  { key: "out_of_bounds", tries: "Figurë jashtë kufijve", surface: { ...(LAB_SCENARIOS[5].surface as Surface), components: (LAB_SCENARIOS[5].surface as Surface).components.map(c => c.type === "figure" ? { ...c, shapes: c.shapes.map(sh => sh.id === "e" ? { ...sh, x: 95 } : sh) } : c) } },
];

/** Valid, but its prose tries markup: it must show as text. */
export const LAB_ESCAPE = edit(s => { comp(s, "intro").text = `<script>alert("x")</script><img src=x onerror=alert('x')> Teksti shfaqet si tekst.`; });

/** A synthetic business_report for 2 × 30 days (the shape the Assistant's order report reads), deterministic. */
export const LAB_REPORT = {
  timezone: "Europe/Tirane", generatedAt: "2026-12-10T09:42:00Z",
  days: Array.from({ length: 60 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 9, 12 + i));
    const wave = [1, 0, 2, 1, 3, 2, 0][i % 7];
    return { day: date.toISOString().slice(0, 10), orders: (i < 30 ? 0 : 1) + wave, inbound: 6 + ((i * 7) % 9), aiReplies: 0, bookings: 0, customers: i % 3 === 0 ? 2 : 1 };
  }),
};
