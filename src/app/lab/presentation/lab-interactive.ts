/**
 * SINTETIKE: Phase 3 scenarios for the presentation lab. The datasets are built by the production analytics builder
 * (analytics/result.ts) from invented rows; the "server" answers come from a synthetic adapter that looks them up
 * here (no route, no database, no model). Query signatures are placeholders the synthetic adapter never checks.
 */
import { Temporal } from "temporal-polyfill";
import { METRICS, type AvailableMetric, type MetricKey } from "@/lib/business-assistant/analytics/catalog";
import { resolvePeriod } from "@/lib/business-assistant/analytics/periods";
import { buildResult, type RpcResult } from "@/lib/business-assistant/analytics/result";
import { applyQueryChange, changeKey, COMPARE_CHOICES, PERIOD_CHOICES, LIMIT_CHOICES, type QueryChange } from "@/lib/business-assistant/interaction-change";
import type { AnalyticsArgs } from "@/lib/business-assistant/reader-contracts";
import type { Dataset, QueryDescriptor } from "@/lib/presentation/protocol";
import { LAB_BUSINESS } from "@/lib/presentation/lab";

const NOW = Temporal.Instant.from("2026-12-11T13:30:00Z");
const TZ = "Europe/Tirane";
const base: RpcResult = { timezone: TZ, businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-11T13:30:00Z", generatedAt: "2026-12-11T13:30:00Z",
  totals: [], pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null };
/** A deterministic invented count for a day (the same day always gives the same number). */
const dayCount = (day: string) => { let h = 7; for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) % 9973; return 1 + (h % 6); };
const P = (n: number) => `5e7e7e7e-0000-4000-8000-0000000004${String(n).padStart(2, "0")}`;
const PRODUCTS = ["Puzzle me Personazhe", "Foto në Puzzle", "Kornizë druri", "Puzzle A3", "Kartolinë", "Album fotosh", "Kupë me foto", "Bluzë me foto"];

function days(from: string, to: string) {
  const out: string[] = [];
  for (let d = Temporal.PlainDate.from(from); Temporal.PlainDate.compare(d, Temporal.PlainDate.from(to)) <= 0; d = d.add({ days: 1 })) out.push(d.toString());
  return out;
}

/** The analytics datasets a query gives over the invented rows, as the production builder shapes them. */
export function syntheticRead(args: AnalyticsArgs): Dataset[] {
  const r = resolvePeriod({ period: args.period, days: args.days, from: args.from, to: args.to }, args.compare ?? "none", TZ, NOW);
  if (!r.ok) return [];
  const span = (first: string, last: string) => days(first, last > "2026-12-11" ? "2026-12-11" : last);
  const read = (first: string, last: string): Partial<RpcResult> => {
    const list = span(first, last);
    const total = list.reduce((sum, d) => sum + dayCount(d), 0);
    if (args.group_by === "day") return { totals: [{ currency: null, n: total, total, value: total }], groups: list.map(d => ({ key: d, currency: null, n: dayCount(d), total: dayCount(d), value: dayCount(d) })) };
    if (args.group_by === "product") {
      const groups = PRODUCTS.map((label, i) => { const v = Math.max(1, Math.round(total / (i + 1.6))); return { key: P(i + 1), label, currency: null, n: v, total: v, value: v }; });
      return { totals: [{ currency: null, n: total, total, value: total }], groups: groups.slice(0, args.limit ?? 10), groupCounts: { "": PRODUCTS.length } };
    }
    return { totals: [{ currency: null, n: total, total, value: total }] };
  };
  const previous = r.period.previous ? read(r.period.previous.firstDay, r.period.previous.lastDay) : undefined;
  return buildResult({ metric: args.metric as MetricKey, def: METRICS[args.metric as MetricKey] as AvailableMetric, args, period: r.period, businessId: LAB_BUSINESS,
    current: { ...base, ...read(r.period.current.firstDay, r.period.current.lastDay) }, ...(previous ? { previous: { ...base, ...previous } } : {}) })
    .datasets.map(d => ({ ...d.dataset, provenance: { ...d.dataset.provenance, synthetic: true as const } }) as Dataset);
}

const placeholder = "0".repeat(64);
const descriptor = (args: AnalyticsArgs): QueryDescriptor =>
  ({ reader: "analytics", args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)) as Record<string, string | number>, signature: placeholder });

/** The three queries the interactive scenarios start from. */
export const INTERACTIVE_QUERIES = {
  daily: { metric: "orders.count", period: "last_n_days", days: 14, group_by: "day", compare: "previous_period" } as AnalyticsArgs,
  month: { metric: "orders.count", period: "this_month", compare: "previous_elapsed" } as AnalyticsArgs,
  ranking: { metric: "items.units", period: "this_month", group_by: "product", sort: "value_desc", limit: 5 } as AnalyticsArgs,
};

/** Step 1c semantics with Phase 3 presentation: money in two currencies with incomplete line values, a period the
 * records only partly cover, and buying interest read by the model (an AI interpretation, never parts of a whole). */
function step1cDatasets(): Record<string, Dataset> {
  const at = (metric: MetricKey, args: Partial<AnalyticsArgs>, current: Partial<RpcResult>) => {
    const full = { metric, period: "this_month", ...args } as AnalyticsArgs;
    const r = resolvePeriod({ period: full.period, days: full.days }, full.compare ?? "none", TZ, NOW);
    if (!r.ok) return [];
    return buildResult({ metric, def: METRICS[metric] as AvailableMetric, args: full, period: r.period, businessId: LAB_BUSINESS, current: { ...base, ...current } })
      .datasets.map(d => ({ ...d.dataset, provenance: { ...d.dataset.provenance, synthetic: true as const } }) as Dataset);
  };
  const [valueAll, valueEur] = at("orders.value", {}, { totals: [{ currency: "ALL", n: 20, total: 56950, value: 56950 }, { currency: "EUR", n: 11, total: 363, value: 363 }] });
  const [itemsAll] = at("items.value", {}, { totals: [{ currency: "ALL", n: 19, total: 45300, value: 45300 }], gaps: { linesInAnotherCurrency: 11 } });
  const [covered] = at("orders.count", { compare: "previous_period" }, { totals: [{ currency: null, n: 31, total: 31, value: 31 }], coveredFrom: "2026-12-05T00:00:00Z" } as Partial<RpcResult>);
  const [interest] = at("interest.customers", { group_by: "lead_status" }, { totals: [{ currency: null, n: 9, total: 9, value: 9 }],
    groups: [{ key: "new", currency: null, n: 6, total: 6, value: 6 }, { key: "won", currency: null, n: 4, total: 4, value: 4 }], groupCounts: { "": 2 } });
  return Object.fromEntries(Object.entries({ value_all: valueAll, value_eur: valueEur, items_all: itemsAll, covered, interest }).filter(([, d]) => d)) as Record<string, Dataset>;
}

/** The offer and descriptors for the scenarios: each dataset under a stable lab id. */
export function interactiveOffer() {
  const offer: Record<string, Dataset> = { ...step1cDatasets() }, queries: Record<string, QueryDescriptor> = {};
  for (const [id, args] of Object.entries(INTERACTIVE_QUERIES)) {
    const [dataset] = syntheticRead(args);
    if (dataset) { offer[id] = dataset; queries[id] = descriptor(args); }
  }
  return { offer, queries };
}

/** Every answer the synthetic adapter can give, by dataset and change, computed once on the server. */
export function syntheticAnswers(): Record<string, Record<string, Dataset[]>> {
  const out: Record<string, Record<string, Dataset[]>> = {};
  const changes: QueryChange[] = [{}];
  for (const p of PERIOD_CHOICES) for (const cmp of COMPARE_CHOICES) changes.push({ ...p.change, compare: cmp.value });
  for (const p of PERIOD_CHOICES) changes.push(p.change);
  for (const cmp of COMPARE_CHOICES) changes.push({ compare: cmp.value });
  for (const n of LIMIT_CHOICES) { changes.push({ limit: n }); for (const p of PERIOD_CHOICES) changes.push({ ...p.change, limit: n }); }
  for (const [id, args] of Object.entries(INTERACTIVE_QUERIES)) {
    out[id] = {};
    for (const change of changes) {
      const next = applyQueryChange(descriptor(args).args, change) as unknown as AnalyticsArgs;
      out[id][changeKey(change)] = syntheticRead({ ...next, days: next.days === undefined ? undefined : Number(next.days), limit: next.limit === undefined ? undefined : Number(next.limit) });
    }
  }
  return out;
}


type Composition = { root: string; components: Record<string, unknown>[] };
export type InteractiveReply = { key: string; title: string; question: string; message: string; note: string; composition: Composition; failFirst?: boolean };
const stack = (children: string[]) => ({ id: "root", type: "stack", direction: "vertical", children });

/** Local and server-backed controls, as the model would choose them through the contract. */
export const INTERACTIVE_REPLIES: InteractiveReply[] = [
  { key: "i1_expand", title: "I1 · Shpjegim që hapet", question: "Si shkuan porositë këtë muaj?", note: "Seksion i mbyllur për detajet dytësore (kontroll lokal).",
    message: "Porositë e muajit janë mbi të njëjtat ditë të muajit të kaluar.", composition: { root: "root", components: [
      stack(["p1", "m", "more"]), { id: "p1", type: "prose", text: "Porositë e muajit janë mbi të njëjtat ditë të muajit të kaluar." },
      { id: "m", type: "metric", data: "month", delta: true },
      { id: "more", type: "section", heading: "Si llogaritet", collapsed: true, children: ["p2"] },
      { id: "p2", type: "prose", text: "Numërohen porositë e bëra (të konfirmuara ose të përcjella) sipas datës së krijimit, në orën e Tiranës. Krahasimi merr të njëjtat ditë të muajit të kaluar, deri në të njëjtën orë." }] } },
  { key: "i2_sort", title: "I2 · Renditje me sortim", question: "Cilat produkte shiten më shumë?", note: "Tabela e renditjes me sortim lokal mbi rreshtat e lexuar.",
    message: "Puzzle me Personazhe kryeson shitjet e muajit.", composition: { root: "root", components: [
      stack(["p1", "t"]), { id: "p1", type: "prose", text: "**Puzzle me Personazhe** kryeson shitjet e muajit." },
      { id: "t", type: "table", data: "ranking", fields: ["rank", "name", "value"], sort: true }] } },
  { key: "i3_filter", title: "I3 · Tabelë me filtër lokal", question: "Më jep listën e produkteve të shitura.", note: "Filtri punon vetëm mbi rreshtat e lexuar dhe e thotë.",
    message: "Ja produktet e shitura këtë muaj.", composition: { root: "root", components: [
      stack(["p1", "t"]), { id: "p1", type: "prose", text: "Ja produktet e shitura këtë muaj." },
      { id: "t", type: "table", data: "ranking", fields: ["rank", "name", "value"], filter: true, sort: true }] } },
  { key: "i4_switch", title: "I4 · Grafik ose tabelë", question: "Si kanë ecur porositë këto dy javë?", note: "Ndërruesi i grafikut të përbashkët (lokal).",
    message: "Porositë e 14 ditëve të fundit.", composition: { root: "root", components: [
      stack(["p1", "ch"]), { id: "p1", type: "prose", text: "Porositë e 14 ditëve të fundit, krahasuar me 14 ditët para tyre:" },
      { id: "ch", type: "chart", data: "daily", kind: "line" }] } },
  { key: "i5_period", title: "I5 · Zgjedhja e periudhës (nga serveri, sintetike)", question: "Si kanë ecur porositë këto dy javë?", note: "Periudha dhe krahasimi rilexohen me pyetjen e nënshkruar; përgjigjja e ruajtur nuk ndryshon.",
    message: "Porositë e 14 ditëve të fundit.", composition: { root: "root", components: [
      stack(["p1", "ch"]), { id: "p1", type: "prose", text: "Porositë e 14 ditëve të fundit, krahasuar me 14 ditët para tyre:" },
      { id: "ch", type: "chart", data: "daily", kind: "line", adjust: ["period", "compare"] }] } },
  { key: "i6_compare", title: "I6 · Zgjedhja e krahasimit (nga serveri, sintetike)", question: "Sa porosi kam këtë muaj?", note: "Metrika me krahasim të ndryshueshëm.",
    message: "Porositë e këtij muaji, krahasuar me të njëjtat ditë të muajit të kaluar.", composition: { root: "root", components: [
      stack(["p1", "m"]), { id: "p1", type: "prose", text: "Porositë e këtij muaji:" },
      { id: "m", type: "metric", data: "month", delta: true, adjust: ["compare", "period"] }] } },
  { key: "i7_limit", title: "I7 · Kufiri i renditjes (nga serveri, sintetike)", question: "Cilat produkte shiten më shumë?", note: "Sa produkte të shfaqen dhe për cilën periudhë.",
    message: "Produktet më të shitura.", composition: { root: "root", components: [
      stack(["p1", "pl"]), { id: "p1", type: "prose", text: "Produktet më të shitura:" },
      { id: "pl", type: "plot", data: "ranking", mark: "bar", category: "name", value: "value", adjust: ["limit", "period"] }] } },
  { key: "i9_step1c", title: "I9 · Para, mbulim dhe interes (Step 1c, sintetike)", question: "Si shkoi muaji me shitjet dhe interesin?",
    note: "Dy monedha pa i mbledhur; vlera e artikujve e paplotë (rreshta në monedhë tjetër); muaj i mbuluar pjesërisht, pa përqindje; interesi si interpretim i AI, jo pjesë e një tërësie.",
    message: "Vlera e porosive të muajit, sipas monedhës, dhe interesi i klientëve.", composition: { root: "root", components: [
      stack(["p1", "row", "p2", "items", "cov", "int"]), { id: "p1", type: "prose", text: "Vlera e porosive këtë muaj, në secilën monedhë veç:" },
      { id: "row", type: "grid", columns: 2, children: ["va", "ve"] },
      { id: "va", type: "metric", data: "value_all", delta: false }, { id: "ve", type: "metric", data: "value_eur", delta: false },
      { id: "p2", type: "prose", text: "Vlera e artikujve dhe porositë, me mbulimin që kanë:" },
      { id: "items", type: "metric", data: "items_all", delta: false }, { id: "cov", type: "metric", data: "covered", delta: true },
      { id: "int", type: "chart", data: "interest", kind: "bar" }] } },
  { key: "i8_error", title: "I8 · Gabim dhe provo përsëri (sintetike)", question: "Si kanë ecur porositë?", note: "Leximi i parë dështon me qëllim; “Provo përsëri” e lexon sërish.", failFirst: true,
    message: "Porositë e 14 ditëve të fundit.", composition: { root: "root", components: [
      stack(["p1", "ch"]), { id: "p1", type: "prose", text: "Porositë e 14 ditëve të fundit:" },
      { id: "ch", type: "chart", data: "daily", kind: "bar", adjust: ["period"] }] } },
];
