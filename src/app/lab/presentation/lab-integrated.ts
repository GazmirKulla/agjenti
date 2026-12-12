/**
 * SINTETIKE: Phase 4a integration cases for the presentation lab (development only). Unlike lab-rich.ts, nothing here
 * is a hand-made dataset: each one is built by the production adapters (reader-datasets.ts, analytics/result.ts) from
 * output in the exact shape the entity readers, the operational search and the analytics SQL return. The records are
 * invented and de-identified; no business, database or model is read. The compositions are hand-written in the
 * answer contract's form.
 *
 * Photos: outside https links as a product record can hold them (public placeholder images, fixed seeds), one that
 * does not resolve, one stored under another business's folder (refused by the adapter) and products without one.
 */
import { Temporal } from "temporal-polyfill";
import type { Dataset } from "@/lib/presentation/protocol";
import { LAB_BUSINESS, OTHER_BUSINESS } from "@/lib/presentation/lab";
import { collectDatasets, searchDatasets } from "@/lib/business-assistant/reader-datasets";
import { METRICS, type AvailableMetric, type MetricKey } from "@/lib/business-assistant/analytics/catalog";
import { resolvePeriod } from "@/lib/business-assistant/analytics/periods";
import { buildResult, type RpcResult } from "@/lib/business-assistant/analytics/result";
import type { AnalyticsArgs } from "@/lib/business-assistant/reader-contracts";
import type { LabReply } from "./lab-compositions";

const TZ = "Europe/Tirane";
const NOW = Temporal.Instant.from("2026-12-12T10:15:00Z");
const id = (n: number) => `5e7e7e7e-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;
const CUSTOMER = "5e7e7e7e-0000-4000-8000-000000000401";
const photo = (seed: string) => `https://picsum.photos/seed/${seed}/480/360`;
const STORAGE = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "https://db.example.invalid";

/** Rows as searchContext returns a product search (compactProduct keys). */
export const PRODUCT_SEARCH = { kind: "product", query: "puzzle", partial: false, total: 7, rows: [
  { id: id(1), name: "Puzzle me personazhe", image_url: photo("agj-int-puzzle"), price_amount: 2200, currency: "ALL", is_active: true, archived_at: null },
  { id: id(2), name: "Foto në puzzle A4", image_url: photo("agj-int-photo"), price_amount: 2200, currency: "ALL", is_active: true, archived_at: null },
  { id: id(3), name: "Kornizë druri", image_url: null, price_amount: 900, currency: "ALL", is_active: true, archived_at: null },
  { id: id(4), name: "Puzzle A3 me emër për fëmijë", image_url: "https://images.example.invalid/missing.jpg", price_amount: 3100, currency: "ALL", is_active: false, archived_at: null },
  { id: id(5), name: "Kupë me foto", image_url: `${STORAGE}/storage/v1/object/public/product-images/${OTHER_BUSINESS}/x.jpg`, price_amount: 1200, currency: "ALL", is_active: true, archived_at: null },
  { id: id(6), name: "Kalendar 2027", image_url: photo("agj-int-calendar"), price_amount: 1500, currency: "ALL", is_active: true, archived_at: "2026-11-30T10:00:00Z" }] };

/** Rows as searchOperations returns an order search, in two currencies (never one money column). */
export const ORDER_SEARCH = { kind: "order", total: 3, rows: [
  { id: id(11), order_number: 1062, status: "confirmed", total_amount: 4400, currency: "ALL", created_at: "2026-12-11T15:20:00Z" },
  { id: id(12), order_number: 1061, status: "submitted", total_amount: 58, currency: "EUR", created_at: "2026-12-10T09:05:00Z" },
  { id: id(13), order_number: 1060, status: "pending_reconciliation", total_amount: 1200, currency: "ALL", created_at: "2026-12-09T22:40:00Z" }] };

const cite = (type: string, cid: string, label: string) => ({ type, id: cid, label });
/** readProductDetail's output for one product: record fact, analytics facts by class (requested partly covered), its photo apart. */
export const PRODUCT_DETAIL = { status: "read", complete: false, media: { image: photo("agj-int-puzzle") }, facts: [
  { class: "verified", at: "2026-11-15T10:00:00Z", cite: cite("product", id(1), "Puzzle me personazhe"),
    values: { product: "Puzzle me personazhe", price: "2 200 ALL · 25 EUR", status: "Aktiv", availability: "Në dispozicion", stock: "18 në stok", kind: "product", image: "recorded" } },
  { class: "verified", at: null, cite: cite("product", id(1), "Puzzle me personazhe"), values: { productMetric: "ordered", total: 32 } },
  { class: "verified", at: null, cite: cite("product", id(1), "Puzzle me personazhe"), values: { productMetric: "presented", total: 14, coverage: { recordsFrom: "2026-12-01", current: "partial" } } },
  { class: "verified", at: null, cite: cite("product", id(1), "Puzzle me personazhe"), values: { productMetric: "referenced", total: 5, coverage: { recordsFrom: "2026-12-01", current: "partial" } } },
  { class: "ai_interpretation", at: null, cite: cite("product", id(1), "Puzzle me personazhe"), values: { productMetric: "requested", total: 3, coverage: { recordsFrom: "2026-12-01", current: "partial" } } }] };

/** readCustomerDetail's output: record, declared field names only, the agent's reading, orders in two currencies. */
export const CUSTOMER_DETAIL = { status: "read", complete: true, facts: [
  { class: "verified", at: "2026-03-04T10:00:00Z", cite: cite("customer", CUSTOMER, "Klienti Demo"),
    values: { customer: "Klienti Demo", since: "4 mars 2026", lastActivity: "2026-12-10T18:42:00Z", channels: ["instagram", "whatsapp"], conversations: 3, contact: "phone_recorded", archived: false } },
  { class: "customer_declared", at: "2026-12-03T10:00:00Z", cite: cite("customer", CUSTOMER, "Klienti Demo"), values: { declaredFields: ["name", "phone", "city"] } },
  { class: "ai_interpretation", at: "2026-12-10T18:42:00Z", cite: cite("customer", CUSTOMER, "Klienti Demo"),
    values: { latestInterest: "Gati për porosi", interestAt: "10 dhjetor 2026", interestOn: "2026-12-10T18:42:00Z", meaning: "the agent's latest reading; not a sale" } },
  { class: "verified", at: null, cite: cite("customer", CUSTOMER, "Klienti Demo"),
    values: { customerMetric: "orders", total: [{ currency: "ALL", value: 15400, records: 5 }, { currency: "EUR", value: 58, records: 1 }], gaps: {} } }] };

/** readReadiness's output: the automatic process's capabilities as the server reads them. */
export const READINESS = { status: "read", complete: true, facts: [
  { capability: "answers", ready: true, reason: "Agjenti u përgjigjet pyetjeve nga njohuritë." },
  { capability: "orders", ready: true, reason: "Agjenti merr porosi." },
  { capability: "bookings", ready: false, reason: "Shto të paktën një shërbim aktiv që pranon rezervime." },
  { capability: "handoff", ready: false, reason: "Vendos kë njofton Agjenti kur kalon bisedën." }]
  .map(r => ({ class: "verified", at: null, cite: cite("readiness", r.capability, r.capability), values: { capability: r.capability, label: ({ answers: "Përgjigjet", orders: "Merr porosi", bookings: "Rezervon", handoff: "Kalon te ekipi" } as Record<string, string>)[r.capability], ready: r.ready, detail: r.reason } })) };

/** readWorkflow's output for the business's own published process (flowGraphs keys). */
export const WORKFLOW = { status: "read", complete: true, facts: [{ class: "verified", at: null, cite: cite("workflow", "order", "Procesi: Porosi"),
  values: { source: "own", flow: "order", label: "Porosi", kind: "order", steps: 6, graph: {
    nodes: [{ key: "n1", label: "Mesazh i ri", kind: "start" }, { key: "n2", label: "Zgjedh produktin", kind: "step" }, { key: "n3", label: "Ka stok?", kind: "condition" },
      { key: "n4", label: "Konfirmon porosinë", kind: "confirm" }, { key: "n5", label: "Kalon te ekipi", kind: "handoff" }, { key: "n6", label: "Porosia u regjistrua", kind: "end" }],
    edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }, { from: "n3", to: "n4", label: "po" }, { from: "n3", to: "n5", label: "jo" }, { from: "n4", to: "n6" }] } } }] };

const base: RpcResult = { timezone: TZ, businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-12T10:15:00Z", generatedAt: "2026-12-12T10:15:00Z",
  totals: [], pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null };
/** One analytics reading through the production result builder, as the SQL function returns it. */
function analytics(args: AnalyticsArgs, current: Partial<RpcResult>, since?: string) {
  const r = resolvePeriod({ period: args.period, days: args.days, from: args.from, to: args.to }, args.compare ?? "none", TZ, NOW);
  if (!r.ok) throw new Error(r.error);
  return buildResult({ metric: args.metric as MetricKey, def: METRICS[args.metric as MetricKey] as AvailableMetric, args, period: r.period, businessId: LAB_BUSINESS,
    current: { ...base, ...(since ? { businessSince: since } : {}), ...current } }).datasets;
}
const g = (key: string, value: number, extra: Record<string, unknown> = {}) => ({ key, currency: null, n: value, total: value, value, ...extra });

type Read = "products" | "orders" | "product_detail" | "customer_detail" | "readiness" | "workflow" | "status" | "value" | "requested";
export type IntegratedTurn = { offer: Record<string, Dataset>; parts: Record<string, string[]> };
/**
 * One turn's presentation offer as the service collects it (at most LIMITS.datasets): the reads it made, each through
 * the production adapter, with the currency parts of one analytics reading recorded as the service records them.
 */
export function integratedTurn(reads: readonly Read[]): IntegratedTurn {
  const offer: Record<string, Dataset> = {};
  const parts: Record<string, string[]> = {};
  const add = (kind: string, out: unknown) => collectDatasets(kind, out as Parameters<typeof collectDatasets>[1], LAB_BUSINESS, offer, undefined, { timezone: TZ });
  // The analytics reader hands its own datasets in (ReaderOutput.datasets); the lab names them for readable compositions.
  const reading = (named: Record<string, Dataset>) => collectDatasets("analytics", { status: "read", complete: true, facts: [], datasets: named }, LAB_BUSINESS, offer, undefined, { timezone: TZ, parts });
  for (const read of reads) {
    if (read === "products") Object.assign(offer, searchDatasets(PRODUCT_SEARCH, LAB_BUSINESS, TZ));
    else if (read === "orders") Object.assign(offer, searchDatasets(ORDER_SEARCH, LAB_BUSINESS, TZ));
    else if (read === "product_detail") add(read, PRODUCT_DETAIL);
    else if (read === "customer_detail") add(read, CUSTOMER_DETAIL);
    else if (read === "readiness") add(read, READINESS);
    else if (read === "workflow") add(read, WORKFLOW);
    else if (read === "status") reading({ order_status: analytics({ metric: "orders.count", period: "this_month", group_by: "status" } as AnalyticsArgs,
      { totals: [{ currency: null, n: 41, total: 41, value: 41 }], groups: [g("confirmed", 29), g("submitted", 12)], groupCounts: { "": 2 },
        pending: [{ currency: null, n: 2, total: 0 }], excluded: { draft: 3, failed: 1 } })[0].dataset });
    else if (read === "value") reading(Object.fromEntries(analytics({ metric: "orders.value", period: "this_month" } as AnalyticsArgs,
      { totals: [{ currency: "ALL", n: 39, total: 86200, value: 86200 }, { currency: "EUR", n: 2, total: 116, value: 116 }] }).map((d, i) => [`order_value_${i + 1}`, d.dataset])));
    else reading({ requested_products: analytics({ metric: "products.requested", period: "this_month", group_by: "product" } as AnalyticsArgs,
      { totals: [{ currency: null, n: 6, total: 6, value: 6 }], groups: [g(id(1), 4, { label: "Puzzle me personazhe" }), g(id(5), 3, { label: "Kupë me foto" }), g(id(2), 1, { label: "Foto në puzzle A4" })], groupCounts: { "": 3 } },
      "2026-12-01T00:00:00Z")[0].dataset });
  }
  return { offer, parts };
}

const c = (root: string, components: Record<string, unknown>[]) => ({ root, components }) as LabReply["composition"];
const coll = (layout: string) => c("root", [{ id: "root", type: "stack", direction: "vertical", children: ["p", "list"] },
  { id: "p", type: "prose", text: "Ja produktet që gjeta për «puzzle»." }, { id: "list", type: "collection", data: "products", layout, rows: null, fields: null }]);

export type IntegratedReply = LabReply & { parts: Record<string, string[]> };
export function integratedReplies(): IntegratedReply[] {
  const keyOf = (turn: IntegratedTurn, test: (k: string) => boolean) => Object.keys(turn.offer).find(test)!;
  const r = (reads: readonly Read[], key: string, title: string, question: string, note: string, message: string, composition: (t: IntegratedTurn) => LabReply["composition"]): IntegratedReply => {
    const turn = integratedTurn(reads);
    return { key, title, question, note, message, composition: composition(turn), offer: turn.offer, parts: turn.parts };
  };
  const productKey = (t: IntegratedTurn) => keyOf(t, k => /^product_[0-9a-f]{8}$/.test(k));
  return [
    r(["products"], "i1_carousel", "4a+ · Kërkim produktesh: karusel", "Më trego puzzle-t.", "Nga kërkimi i produkteve: foto nga regjistri, një që nuk hapet, një nga dosja e një biznesi tjetër (refuzohet), pa foto; 6 nga 7.",
      "Gjeta 7 produkte me «puzzle»; ja 6 prej tyre.", () => coll("carousel")),
    r(["products"], "i2_grid", "4a+ · Kërkim produktesh: rrjetë", "Më trego puzzle-t.", "I njëjti dataset si rrjetë.", "Gjeta 7 produkte.", () => coll("grid")),
    r(["products"], "i3_list", "4a+ · Kërkim produktesh: listë", "Më trego puzzle-t.", "I njëjti dataset si listë kompakte.", "Gjeta 7 produkte.", () => coll("list")),
    r(["product_detail"], "i4_product", "4a+ · Produkti: kartë dhe interesi", "Si po shkon puzzle me personazhe?", "product_detail: karta e lidhur me faqen e produktit; klasat e interesit mbivendosen (pa total), mbulimi nga 1 dhjetori.",
      "Puzzle me personazhe ka 32 njësi të porositura në 30 ditë.", t => c("root", [{ id: "root", type: "stack", direction: "vertical", children: ["card", "row"] },
        { id: "card", type: "entity", data: productKey(t), row: "r1" }, { id: "row", type: "grid", columns: 2, children: ["units", "interest"] },
        { id: "units", type: "metric", data: `${productKey(t)}_units`, delta: false }, { id: "interest", type: "status", data: `${productKey(t)}_interest` }])),
    r(["customer_detail"], "i5_customer", "4a+ · Klienti: profili", "Kush është Klienti Demo?", "customer_detail: vlera e porosive në ALL dhe EUR si një masë; seksionet e deklaruara dhe të AI-së të etiketuara; pa lidhje (s'ka faqe klienti).",
      "Klienti Demo ka 6 porosi të bëra këtë vit.", t => c("card", [{ id: "card", type: "entity", data: keyOf(t, k => k.startsWith("customer_")), row: "r1" }])),
    r(["orders"], "i6_orders", "4a+ · Porositë: lista", "Cilat janë porositë e fundit?", "Kërkim porosish: dy monedha, prandaj shuma mbetet tekst me monedhën; secila lidhet me ?order=<id>.",
      "Tri porositë e fundit.", () => c("list", [{ id: "list", type: "collection", data: "orders", layout: "list", rows: null, fields: null }])),
    r(["status"], "i7_donut", "4a+ · Statuset: unazë", "Si ndahen porositë e muajit sipas statusit?", "orders.count sipas statusit, të gjitha pjesët: ekskluzive, prandaj unazë.",
      "41 porosi të bëra këtë muaj.", () => c("ring", [{ id: "ring", type: "donut", data: "order_status" }])),
    r(["requested"], "i8_requested", "4a+ · Produktet që klientët nisën t’i porosisin", "Cilat produkte po kërkojnë klientët?", "products.requested sipas produktit: interpretim i AI, klientë të dallueshëm që mbivendosen; mbulimi nis më 1 dhjetor.",
      "Puzzle me personazhe prin.", () => c("root", [{ id: "root", type: "stack", direction: "vertical", children: ["p", "bars"] },
        { id: "p", type: "prose", text: "Këto janë produktet për të cilat klientët nisën porosinë, sipas leximit të Agjentit." },
        { id: "bars", type: "plot", data: "requested_products", mark: "bar", category: "name", value: "value", rows: null }])),
    r(["readiness"], "i9_readiness", "4a+ · Gatishmëria: listë dhe progres", "Çfarë i mungon Agjentit?", "readiness: dy të kryera, dy në pritje me arsyen e serverit; progresi 2 nga 4.",
      "Agjentit i mungojnë rezervimet dhe kalimi te ekipi.", () => c("root", [{ id: "root", type: "stack", direction: "vertical", children: ["bar", "list"] },
        { id: "bar", type: "progress", data: "readiness" }, { id: "list", type: "checklist", data: "readiness" }])),
    r(["workflow"], "i10_workflow", "4a+ · Procesi i publikuar", "Si e merr Agjenti një porosi?", "workflow: procesi i vetë biznesit, i publikuar; listë në ekran të ngushtë.",
      "Ky është procesi yt i publikuar për porositë.", t => c("d", [{ id: "d", type: "diagram", data: keyOf(t, k => k.startsWith("workflow_")) }])),
    r(["value", "status", "products"], "i11_report", "4a+ · Raport i përbërë", "Si shkon muaji?", "Prozë, vlera në dy monedha (zgjidhet vetëm ALL, EUR shtohet), unaza e statuseve, kartat e produkteve.",
      "Muaji ka 41 porosi të bëra.", () => c("root", [{ id: "root", type: "stack", direction: "vertical", children: ["p", "top", "cards"] },
        { id: "p", type: "prose", text: "Porositë e bëra këtë muaj, vlera e tyre dhe produktet që po kërkohen." },
        { id: "top", type: "grid", columns: 2, children: ["value", "ring"] },
        { id: "value", type: "metric", data: "order_value_1", delta: false }, { id: "ring", type: "donut", data: "order_status" },
        { id: "cards", type: "collection", data: "products", layout: "carousel", rows: ["r1", "r2", "r3"], fields: null }])),
  ];
}
