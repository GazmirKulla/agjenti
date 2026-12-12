/**
 * SINTETIKE: Phase 4a cases for the presentation lab (development only). Invented datasets stand in for the entity
 * readers the backend session owns (docs/research/assistant-rich-ui-phase4a.md, provisional contract); no production
 * path imports this. The compositions are hand-written in the answer contract's form; no model wrote them and the
 * running Assistant never picks a layout from this list.
 *
 * Photos: public placeholder images (picsum.photos, fixed seeds) so the lab shows real loading, one link that does not
 * resolve (the fallback), and rows without a photo. No business's photo is used.
 */
import type { Dataset } from "@/lib/presentation/protocol";
import { LAB_BUSINESS } from "@/lib/presentation/lab";
import type { LabReply } from "./lab-compositions";

const at = (reader: string, partial = false, evidence?: "declared" | "ai_interpretation") =>
  ({ reader, businessId: LAB_BUSINESS, generatedAt: "2026-12-12T10:15:00Z", timezone: "Europe/Tirane", partial, ...(evidence ? { evidence } : {}), synthetic: true as const });
const P = (n: number) => `5e7e7e7e-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
const photo = (seed: string) => `https://picsum.photos/seed/${seed}/480/360`;

const PRODUCTS: Dataset = { shape: "records", provenance: at("synthetic.products_catalog"), label: "Produktet në katalog", entity: "product", total: 14, linked: true,
  fields: [{ key: "name", label: "Produkti", type: "text", role: "title" }, { key: "photo", label: "Foto", type: "image" },
    { key: "category", label: "Kategoria", type: "text", role: "subtitle" }, { key: "availability", label: "Gjendja", type: "text", role: "status" },
    { key: "price", label: "Çmimi", type: "money", currency: "ALL" }, { key: "sold", label: "Shitur (30 ditë)", type: "count" }, { key: "stock", label: "Stoku", type: "count" }],
  rows: [
    { handle: "r1", id: P(1), values: { name: "Puzzle me personazhe", photo: photo("agj-puzzle"), category: "Puzzle", availability: "Në shitje", price: 2200, sold: 32, stock: 18 } },
    { handle: "r2", id: P(2), values: { name: "Foto në puzzle A4", photo: photo("agj-photo"), category: "Personalizuar", availability: "Në shitje", price: 2200, sold: 7, stock: null } },
    { handle: "r3", id: P(3), values: { name: "Kornizë druri me gdhendje", photo: null, category: "Dekor", availability: "Në shitje", price: 900, sold: 5, stock: 4 } },
    { handle: "r4", id: P(4), values: { name: "Puzzle A3 me emër të personalizuar për fëmijë", photo: "https://images.example.invalid/missing.jpg", category: "Puzzle", availability: "Pa stok", price: 3100, sold: 2, stock: 0 } },
    { handle: "r5", id: P(5), values: { name: "Kupë me foto", photo: photo("agj-mug"), category: "Personalizuar", availability: "Në shitje", price: 1200, sold: 11, stock: 25 } },
    { handle: "r6", id: P(6), values: { name: "Kalendar 2027", photo: photo("agj-calendar"), category: "Dekor", availability: "Së shpejti", price: 1500, sold: 0, stock: null } }] };

/** A customer read for one record: verified order facts (value in two currencies, one measure), what the customer
 * declared, and what the Agent read from conversations, each labelled. No phone or address: not needed to answer. */
const CUSTOMER: Dataset = { shape: "records", provenance: at("synthetic.customer_profile"), label: "Klienti", entity: "customer", total: 1,
  groups: [{ key: "orders", label: "Porositë" }, { key: "said", label: "Çfarë ka thënë klienti" }, { key: "ai", label: "Lexime të Agjentit" }],
  fields: [{ key: "name", label: "Emri", type: "text", role: "title" }, { key: "channel", label: "Kanali", type: "text", role: "subtitle" },
    { key: "orders", label: "Porosi", type: "count" }, { key: "value_all", label: "Vlera e porosive", type: "money", currency: "ALL", measure: "order_value" },
    { key: "value_eur", label: "Vlera e porosive", type: "money", currency: "EUR", measure: "order_value" },
    { key: "last", label: "Aktiviteti i fundit", type: "date" },
    { key: "first", label: "Porosia e parë", type: "date", group: "orders" }, { key: "delivered", label: "Të dorëzuara", type: "count", group: "orders" },
    { key: "city", label: "Qyteti i dërgesës", type: "text", group: "said", evidence: "declared" },
    { key: "pref", label: "Preferenca", type: "text", group: "said", evidence: "declared" },
    { key: "interest", label: "Interes i lexuar", type: "text", group: "ai", evidence: "ai_interpretation" }],
  rows: [{ handle: "r1", id: P(20), values: { name: "Klienti Demo", channel: "Instagram", orders: 5, value_all: 11200, value_eur: 45, last: "2026-12-11T18:40:00Z",
    first: "2026-11-24T09:12:00Z", delivered: 4, city: "Durrës", pref: "Ngjyra pastel, paketim dhuratë", interest: "Puzzle me foto familjare (dy biseda)" } }] };

const ORDER: Dataset = { shape: "records", provenance: at("synthetic.order_detail"), label: "Porosia", entity: "order", total: 1, linked: true,
  groups: [{ key: "items", label: "Artikujt" }, { key: "delivery", label: "Dërgesa" }],
  fields: [{ key: "number", label: "Porosia", type: "text", role: "title" }, { key: "created", label: "Krijuar", type: "date" },
    { key: "status", label: "Statusi", type: "text", role: "status" }, { key: "total", label: "Totali", type: "money", currency: "EUR" },
    { key: "count", label: "Artikuj", type: "count" }, { key: "items", label: "Përmbajtja", type: "text", group: "items" },
    { key: "courier", label: "Korrieri", type: "text", group: "delivery" }, { key: "zone", label: "Zona", type: "text", group: "delivery" }],
  rows: [{ handle: "r1", id: P(30), values: { number: "Porosia #1060", created: "2026-12-10T08:05:00Z", status: "Në printim", total: 34.5, count: 3,
    items: "Puzzle me personazhe × 2, Kornizë druri × 1", courier: "Në pritje të dërgesës", zone: "Brenda zonës" } }] };

export const RICH_OFFER: Record<string, Dataset> = {
  products: PRODUCTS,
  sold_month: { shape: "scalar", provenance: at("synthetic.items_month"), label: "Copë të shitura këtë muaj", unit: "count", value: 57, previous: 49 },
  order_status: { shape: "distribution", provenance: at("synthetic.orders_status"), label: "Porositë sipas statusit", split: "exclusive", parts: [
    { key: "new", label: "Të reja", tone: "accent", value: 9 }, { key: "printing", label: "Në printim", tone: "warning", value: 14 },
    { key: "shipped", label: "Dërguar", tone: "muted", value: 11 }, { key: "delivered", label: "Dorëzuar", tone: "success", value: 21 },
    { key: "cancelled", label: "Anuluar", tone: "danger", value: 3 }] },
  /** Interests the Agent read from conversations: one customer can show several, so these are not slices of a whole. */
  interest: { shape: "distribution", provenance: at("synthetic.product_interest", true, "ai_interpretation"), label: "Interesi i klientëve sipas produktit", split: "overlapping",
    note: "Lexime të Agjentit nga bisedat e 30 ditëve; një klient mund të ketë disa interesa.", parts: [
    { key: "p1", label: "Puzzle me personazhe", tone: "accent", value: 18 }, { key: "p2", label: "Foto në puzzle", tone: "warning", value: 12 },
    { key: "p3", label: "Kupë me foto", tone: "success", value: 7 }] },
  customer: CUSTOMER,
  order: ORDER,
};

/** Readiness of the Agent, as a server check would report it: verified, open, unknown, and suggestions apart. */
export const READINESS_OFFER: Record<string, Dataset> = {
  readiness: { shape: "checklist", provenance: at("synthetic.agent_readiness"), label: "Gatishmëria e Agjentit", items: [
    { key: "catalog", label: "Katalogu ka produkte me çmim", state: "done" },
    { key: "hours", label: "Orari i punës është plotësuar", state: "done" },
    { key: "delivery", label: "Zonat e dërgesës", state: "pending", note: "Mungojnë çmimet e dërgesës jashtë Tiranës." },
    { key: "payments", label: "Mënyrat e pagesës", state: "pending" },
    { key: "instagram", label: "Lidhja me Instagram", state: "unknown", note: "Gjendja e lidhjes nuk u lexua dot tani." },
    { key: "faq", label: "Shto përgjigje për kohën e printimit", state: "suggested", note: "Klientët e pyesin shpesh në biseda." }] },
  flow: { shape: "graph", provenance: at("synthetic.workflow_published"), label: "Procesi i porosisë", origin: "published", nodes: [
    { key: "start", label: "Mesazhi i klientit", kind: "start" }, { key: "collect", label: "Mbledh të dhënat", kind: "step" },
    { key: "zone", label: "Brenda zonës?", kind: "condition" }, { key: "confirm", label: "Konfirmo porosinë", kind: "confirm" },
    { key: "handoff", label: "Kalo te pronari", kind: "handoff" }, { key: "end", label: "Porosia u krijua", kind: "end" }],
    edges: [{ from: "start", to: "collect" }, { from: "collect", to: "zone" }, { from: "zone", to: "confirm", label: "po" },
      { from: "zone", to: "handoff", label: "jo" }, { from: "confirm", to: "end" }] },
  lifecycle: { shape: "graph", provenance: at("synthetic.order_lifecycle"), label: "Si lëviz një porosi", origin: "illustrative", nodes: [
    { key: "new", label: "E re", kind: "start" }, { key: "work", label: "Në punë", kind: "step" }, { key: "sent", label: "Dërguar", kind: "step" },
    { key: "done", label: "Dorëzuar", kind: "end" }],
    edges: [{ from: "new", to: "work" }, { from: "work", to: "sent" }, { from: "sent", to: "done" }] },
};

const c = (root: string, components: Record<string, unknown>[]) => ({ root, components });
const coll = (layout: string, extra: Record<string, unknown> = {}) => c("root", [
  { id: "root", type: "stack", direction: "vertical", children: ["p", "list"] },
  { id: "p", type: "prose", text: "Ja produktet që ke në katalog, të lexuara tani." },
  { id: "list", type: "collection", data: "products", layout, rows: null, fields: null, ...extra }]);

export const RICH_REPLIES: LabReply[] = [
  { key: "r1_carousel", title: "4a · Koleksion: karusel", question: "Më trego produktet që kam në katalog.", offer: RICH_OFFER,
    note: "Të njëjtat të dhëna si më poshtë. Gjashtë nga katërmbëdhjetë: numri i plotë shfaqet. Një foto mungon, një lidhje nuk hapet (rezervë me inicialet).",
    message: "Ja produktet që ke në katalog.", composition: coll("carousel") },
  { key: "r2_grid", title: "4a · I njëjti koleksion: rrjetë", question: "Më trego produktet që kam në katalog.", offer: RICH_OFFER,
    note: "I njëjti dataset si rrjetë; fushat e zgjedhura nga kompozimi (çmimi, stoku).",
    message: "Ja produktet që ke në katalog.", composition: coll("grid", { fields: ["price", "stock"] }) },
  { key: "r3_list", title: "4a · I njëjti koleksion: listë kompakte", question: "Cilat produkte kam pa stok?", offer: RICH_OFFER,
    note: "Listë e ngjeshur me dy rreshta të zgjedhur.",
    message: "Dy produkte kanë nevojë për vëmendje.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "list"] },
      { id: "p", type: "prose", text: "Puzzle A3 ka mbaruar; Kalendari 2027 ende nuk ka stok." },
      { id: "list", type: "collection", data: "products", layout: "list", rows: ["r4", "r6"], fields: ["price", "stock"] }]) },
  { key: "r4_customer", title: "4a · Karta e klientit", question: "Më trego gjithçka për Klientin Demo.", offer: RICH_OFFER,
    note: "Vlera në ALL dhe EUR (një masë, të dyja gjithmonë), data në zonën e biznesit, deklarimet e klientit dhe leximet e AI-së të etiketuara. Pa telefon: nuk duhet për përgjigjen. Klienti nuk ka faqe në panel, prandaj pa lidhje.",
    message: "Klienti Demo ka bërë 5 porosi.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "card"] },
      { id: "p", type: "prose", text: "Klient i rregullt: pesë porosi që nga nëntori, katër të dorëzuara." },
      { id: "card", type: "entity", data: "customer", row: "r1" }]) },
  { key: "r5_order", title: "4a · Karta e porosisë", question: "Ku është porosia 1060?", offer: RICH_OFFER,
    note: "Rreshti i lexuar nga lexuesi si regjistër i këtij biznesi (linked): emri hap porosinë te Porositë.",
    message: "Porosia #1060 është në printim.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "card"] },
      { id: "p", type: "prose", text: "Është në printim; korrieri ende nuk e ka marrë." },
      { id: "card", type: "entity", data: "order", row: "r1" }]) },
  { key: "r6_donut", title: "4a · Shpërndarje si unazë", question: "Si ndahen porositë e muajit sipas statusit?", offer: RICH_OFFER,
    note: "Statuset janë të ndara (çdo porosi në një status): lexuesi e shënon të plotë, ndaj lejohet unaza. Zgjidh një pjesë për ta theksuar.",
    message: "Shumica e porosive janë dorëzuar.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "ring"] },
      { id: "p", type: "prose", text: "Pothuajse gjysma janë dorëzuar; katërmbëdhjetë janë ende në printim." },
      { id: "ring", type: "donut", data: "order_status" }]) },
  { key: "r7_overlap", title: "4a · Shpërndarje që nuk lejohet si unazë", question: "Cilat produkte kanë më shumë interes nga klientët?", offer: RICH_OFFER,
    note: "Interesat e lexuara nga AI mund të mbivendosen: kontrata nuk ofron unazë për to. Shfaqen si shirita të veçantë pa total (një klient numërohet te disa), me etiketën e AI-së dhe shënimin e mbulimit.",
    message: "Puzzle me personazhe ka më shumë interes.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "bars"] },
      { id: "p", type: "prose", text: "Sipas leximeve të Agjentit, interesi më i madh është për puzzle me personazhe." },
      { id: "bars", type: "status", data: "interest" }]) },
  { key: "r7b_overlap_refused", title: "4a · Unazë mbi interesa të mbivendosura: refuzohet", question: "Ma trego interesin si unazë.", offer: RICH_OFFER,
    note: "Kompozimi kërkon unazë për të dhëna që nuk janë të plota: kontrata e refuzon; përgjigjja mbetet tekst.",
    message: "Interesat e lexuara mund të mbivendosen (një klient mund të interesohet për disa produkte), ndaj nuk i shfaq si pjesë të një tërësie.", composition: c("root", [
      { id: "root", type: "donut", data: "interest" }]) },
  { key: "r8_report", title: "4a · Raport i përbërë: performanca e produkteve", question: "Cilat janë produktet e mia më të shitura?", offer: RICH_OFFER,
    note: "Metrikë, renditje, karta produktesh dhe unaza statusesh nga të njëjtat të dhëna; statuset në një seksion të mbyllur.",
    message: "Puzzle me personazhe është më i shituri këtë muaj.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p1", "top", "p2", "cards", "more"] },
      { id: "p1", type: "prose", text: "Muaji shkon mirë për produktet: puzzle me personazhe prin qartë." },
      { id: "top", type: "grid", columns: 2, children: ["m", "rank"] },
      { id: "m", type: "metric", data: "sold_month", delta: true },
      { id: "rank", type: "plot", data: "products", mark: "bar", category: "name", value: "sold", rows: ["r1", "r5", "r2", "r3"] },
      { id: "p2", type: "prose", text: "Tre më të shiturit:" },
      { id: "cards", type: "collection", data: "products", layout: "carousel", rows: ["r1", "r5", "r2"], fields: ["price", "sold"] },
      { id: "more", type: "section", heading: "Porositë sipas statusit", collapsed: true, children: ["ring"] },
      { id: "ring", type: "donut", data: "order_status" }]) },
  { key: "r9_currency", title: "4a · Monedhat: zgjedhje e pjesshme plotësohet", question: "Sa ka shpenzuar Klienti Demo?", offer: RICH_OFFER,
    note: "Kompozimi zgjedh vetëm vlerën në ALL; masa e njëjtë në EUR shfaqet gjithashtu (në kartë dhe në tekstin e ruajtur).",
    message: "Klienti Demo ka porosi në dy monedha.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "t"] },
      { id: "p", type: "prose", text: "Porositë e tij janë në lekë dhe në euro; nuk mblidhen bashkë." },
      { id: "t", type: "table", data: "customer", fields: ["name", "value_all"], rows: null, sort: null, filter: null, adjust: null }]) },
];

export const READINESS_REPLIES: LabReply[] = [
  { key: "r10_checklist", title: "4a · Gatishmëria: listë dhe progres", question: "Çfarë i mungon Agjentit që të punojë mirë?", offer: READINESS_OFFER,
    note: "Progresi: 2 nga 5 hapa (sugjerimi nuk është hap; i panjohuri numërohet si jo i kryer dhe emërtohet). Asgjë nuk shënohet e kryer nga këtu.",
    message: "Agjentit i mungojnë zonat e dërgesës dhe mënyrat e pagesës.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "row"] },
      { id: "p", type: "prose", text: "Dy gjëra mungojnë; lidhja me Instagram nuk u verifikua dot." },
      { id: "row", type: "grid", columns: 2, children: ["bar", "list"] },
      { id: "bar", type: "progress", data: "readiness" },
      { id: "list", type: "checklist", data: "readiness" }]) },
  { key: "r11_workflow", title: "4a · Diagram: procesi i publikuar dhe shpjegim ilustrues", question: "Si funksionon procesi im i porosive?", offer: READINESS_OFFER,
    note: "Procesi i publikuar dhe një shpjegim ilustrues, secili i etiketuar. Në ekran të ngushtë diagrami bëhet listë.",
    message: "Procesi yt mbledh të dhënat, kontrollon zonën dhe konfirmon porosinë.", composition: c("root", [
      { id: "root", type: "stack", direction: "vertical", children: ["p", "flow", "life"] },
      { id: "p", type: "prose", text: "Kur porosia është jashtë zonës, Agjenti ta kalon ty." },
      { id: "flow", type: "diagram", data: "flow" },
      { id: "life", type: "diagram", data: "lifecycle" }]) },
];
