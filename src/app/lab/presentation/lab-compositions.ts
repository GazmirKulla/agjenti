/**
 * SINTETIKE: replies as the answer call would return them (message + composition), for the presentation lab only.
 * No model wrote these and no production path imports them. They are validation scenarios, not templates: the
 * running Assistant never picks a layout from this list, the model composes each reply from the contract.
 *
 * The analytical datasets (monthly totals, product ranking) are invented and stand in for Step 1b readers; the
 * order case goes through the real Step 1a dataset builder (reader-datasets.ts) from a synthetic reader output.
 */
import type { Dataset } from "@/lib/presentation/protocol";
import { collectDatasets } from "@/lib/business-assistant/reader-datasets";
import { LAB_BUSINESS } from "@/lib/presentation/lab";

const at = (reader: string, partial = false) => ({ reader, businessId: LAB_BUSINESS, generatedAt: "2026-12-11T09:30:00Z", timezone: "Europe/Tirane", partial, synthetic: true as const });
const P = (n: number) => `5e7e7e7e-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

/** One offer, many presentations: the same datasets back every case below. */
export const LAB_OFFER: Record<string, Dataset> = {
  month_orders: { shape: "scalar", provenance: at("synthetic.orders_month"), label: "Porosi këtë muaj", unit: "count", value: 48, previous: 39 },
  month_customers: { shape: "scalar", provenance: at("synthetic.customers_month"), label: "Klientë të rinj këtë muaj", unit: "count", value: 31, previous: 34 },
  daily_orders: { shape: "series", provenance: at("synthetic.orders_daily"), label: "Porosi sipas javëve", unit: "count",
    categories: ["Java 1", "Java 2", "Java 3", "Java 4"].map((label, i) => ({ key: `w${i + 1}`, label })),
    series: [{ key: "orders", label: "Porosi", values: [9, 12, 11, 16] }] },
  top_products: { shape: "records", provenance: at("synthetic.products_ranking"), label: "Produktet më të shitura këtë muaj", entity: "product", total: 4,
    fields: [{ key: "name", label: "Produkti", type: "text" }, { key: "units", label: "Copë", type: "count" }, { key: "orders", label: "Porosi", type: "count" },
      { key: "price", label: "Çmimi", type: "money", currency: "ALL" }],
    rows: [
      { handle: "r1", id: P(1), values: { name: "Puzzle me Personazhe", units: 32, orders: 23, price: 2200 } },
      { handle: "r2", id: P(2), values: { name: "Foto në Puzzle", units: 7, orders: 7, price: 2200 } },
      { handle: "r3", id: P(3), values: { name: "Kornizë druri", units: 5, orders: 4, price: 900 } },
      { handle: "r4", id: P(4), values: { name: "Puzzle A3", units: 2, orders: 2, price: 3100 } }] },
  order_status: { shape: "distribution", provenance: at("synthetic.orders_status", true), label: "Porositë sipas statusit (të paplota)", parts: [
    { key: "submitted", label: "E përcjellë", tone: "accent", value: 30 }, { key: "printing", label: "Në printim", tone: "warning", value: 12 },
    { key: "delivered", label: "Dorëzuar", tone: "success", value: 6 }] },
};

type Composition = { root: string; components: Record<string, unknown>[] } | null;
export type LabReply = { key: string; title: string; question: string; message: string; composition: Composition; offer?: Record<string, Dataset>; note: string };

const c = (root: string, components: Record<string, unknown>[]): Composition => ({ root, components });

/** The same offer answered seven ways, then a Step 1a order, an invalid composition and incomplete evidence. */
export const LAB_REPLIES: LabReply[] = [
  { key: "g1_text", title: "1 · Vetëm tekst", question: "Sa porosi kam këtë muaj?", note: "Modeli nuk kompozon: një fjali mjafton.",
    message: "Këtë muaj ke 48 porosi, 9 më shumë se muajin e kaluar.", composition: null },
  { key: "g2_metric", title: "2 · Një metrikë", question: "Si shkon muaji me porositë?", note: "Një metrikë me krahasim; proza vetëm e interpreton.",
    message: "Muaji shkon mirë: porositë janë rritur krahasuar me muajin e kaluar.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "m"] },
      { id: "p1", type: "prose", text: "Muaji shkon mirë: porositë janë rritur krahasuar me muajin e kaluar." },
      { id: "m", type: "metric", data: "month_orders", delta: true }]) },
  { key: "g3_compare", title: "3 · Krahasim", question: "Krahaso dy produktet kryesore.", note: "Krahasimi i dy rreshtave, vetëm fushat që lidhen me pyetjen.",
    message: "Puzzle me Personazhe shitet shumë më tepër se Foto në Puzzle, me të njëjtin çmim.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "cmp"] },
      { id: "p1", type: "prose", text: "Puzzle me Personazhe shitet shumë më tepër se Foto në Puzzle, me të njëjtin çmim." },
      { id: "cmp", type: "comparison", data: "top_products", rows: ["r1", "r2"], fields: ["units", "orders", "price"] }]) },
  { key: "g4_ranking", title: "4 · Renditje me shtylla horizontale", question: "Cilat produkte shiten më shumë?", note: "Primitiva ekzistuese plot (bar) si renditje horizontale.",
    message: "Puzzle me Personazhe kryeson qartë; produktet e tjera mbeten shumë pas.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "rank"] },
      { id: "p1", type: "prose", text: "**Puzzle me Personazhe** kryeson qartë; produktet e tjera mbeten shumë pas." },
      { id: "rank", type: "plot", data: "top_products", mark: "bar", category: "name", value: "units", rows: null }]) },
  { key: "g5_table", title: "5 · Tabelë", question: "Më jep tabelën e produkteve të muajit.", note: "Tabela me fushat e zgjedhura; në celular rrëshqet brenda vetes.",
    message: "Ja produktet e këtij muaji me copët, porositë dhe çmimin.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "t"] },
      { id: "p1", type: "prose", text: "Ja produktet e këtij muaji me copët, porositë dhe çmimin." },
      { id: "t", type: "table", data: "top_products", fields: ["name", "units", "orders", "price"], rows: null }]) },
  { key: "g6_mix", title: "6 · Prozë, metrika dhe grafik", question: "Si ishte ky muaj?", note: "Paragrafë midis të dhënave: metrikat, pastaj grafiku me ndërruesin grafik/tabelë.",
    message: "Muaji ishte më i mirë se i kaluari në porosi, por klientët e rinj u ulën pak. Java e fundit ishte më e forta.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "kpis", "p2", "trend"] },
      { id: "p1", type: "prose", text: "Muaji ishte më i mirë se i kaluari në porosi, por klientët e rinj u ulën pak." },
      { id: "kpis", type: "grid", columns: 2, children: ["m1", "m2"] },
      { id: "m1", type: "metric", data: "month_orders", delta: true },
      { id: "m2", type: "metric", data: "month_customers", delta: true },
      { id: "p2", type: "prose", text: "Java e fundit ishte më e forta e muajit:" },
      { id: "trend", type: "chart", data: "daily_orders", kind: "bar" }]) },
  { key: "g7_full", title: "7 · Prozë, grafik, tabelë dhe vëzhgime", question: "Analizo produktet dhe porositë e muajit.", note: "Një përgjigje më e gjatë: seksione me tituj pa shifra, renditje, tabelë dhe një vëzhgim në fund.",
    message: "Porositë u rritën dhe një produkt sjell shumicën e tyre. Statusi i porosive tregon shumë porosi ende në printim.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "s1", "s2", "p4"] },
      { id: "p1", type: "prose", text: "Porositë u rritën këtë muaj dhe një produkt sjell shumicën e tyre." },
      { id: "s1", type: "section", heading: "Çfarë shitet", children: ["rank", "t"] },
      { id: "rank", type: "plot", data: "top_products", mark: "bar", category: "name", value: "units", rows: null },
      { id: "t", type: "table", data: "top_products", fields: ["name", "orders", "price"], rows: null },
      { id: "s2", type: "section", heading: "Ku janë porositë", children: ["p3", "st"] },
      { id: "p3", type: "prose", text: "Shumica janë përcjellë, por një pjesë e mirë pret ende printimin." },
      { id: "st", type: "status", data: "order_status" },
      { id: "p4", type: "prose", text: "**Vëzhgim:** varësia nga një produkt i vetëm është rrezik nëse stoku ose cilësia e tij ndryshon." }]) },
  { key: "g8_order", title: "8 · Porosia nga Step 1a, me afatin kohor", question: "Ku është porosia 1060 dhe çfarë ka?",
    note: "Dataset-et i ndërton reader-datasets.ts nga një dalje sintetike e lexuesit order_detail (si në prodhim); burimet janë blloku i zakonshëm.",
    message: "Porosia #1060 është në printim në faqen e biznesit dhe ka një artikull.", offer: orderOffer(), composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "row", "tl"] },
      { id: "p1", type: "prose", text: "Porosia #1060 është **në printim** në faqen e biznesit; ende pa dërgesë te korrieri [1]." },
      { id: "row", type: "grid", columns: 2, children: ["items", "total"] },
      { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null },
      { id: "total", type: "metric", data: "order1060_total", delta: false },
      { id: "tl", type: "timeline", data: "order1060_timeline" }]) },
  { key: "g9_invalid", title: "9 · Kompozim i pavlefshëm → tekst", question: "Si shkon muaji?", note: "Lidhje me një dataset që nuk u ofrua: kontrata e refuzon, përgjigjja mbetet tekst pa ndërprerje.",
    message: "Porositë janë rritur këtë muaj.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["m"] },
      { id: "m", type: "metric", data: "revenue_secret", delta: true }]) },
  { key: "g10_partial", title: "10 · Evidencë e paplotë", question: "Si janë porositë sipas statusit?", note: "Dataset-i është i shënuar i paplotë nga lexuesi: sipërfaqja e thotë.",
    message: "Shumica e porosive të lexuara janë përcjellë; lista nuk është e plotë.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "st"] },
      { id: "p1", type: "prose", text: "Shumica e porosive të lexuara janë përcjellë. Lista që u lexua nuk është e plotë, ndaj numrat mund të jenë më të mëdhenj." },
      { id: "st", type: "status", data: "order_status" }]) },
];

/** A synthetic order_detail output, shaped as readers.ts returns it, through the production dataset builder. */
function orderOffer(): Record<string, Dataset> {
  const id = "5e7e7e7e-0000-4000-8000-000000000201";
  const cite = { type: "order", id, label: "Porosia #1060" };
  const offer: Record<string, Dataset> = {};
  collectDatasets("order_detail", { status: "read", complete: true, facts: [
    { class: "verified", at: "2026-12-10T16:59:00Z", cite, values: { number: 1060, items: [{ name: "Foto në Puzzle", quantity: 1 }], total: 2200, currency: "ALL",
      createdAt: "2026-12-10T09:12:00Z", websiteStatus: { label: "Në printim", at: "2026-12-10T16:59:00Z" } } },
    { class: "verified", at: "2026-12-10T11:40:00Z", cite, values: { change: "applied", by: "owner", fields: ["notes"] } },
  ] }, LAB_BUSINESS, offer);
  for (const d of Object.values(offer)) Object.assign(d.provenance, { synthetic: true, generatedAt: "2026-12-11T09:30:00Z" });
  return offer;
}
