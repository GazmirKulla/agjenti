import { createHash } from "node:crypto";
import { z } from "zod";
import { Temporal } from "temporal-polyfill";
import { albanianMonths } from "@/lib/dates/albanian-date";
import { ORDER_STATUSES } from "@/lib/orders/status";
import { COUNTRY_NAMES } from "@/lib/places";
import { Dataset, LIMITS, type Dataset as DatasetType } from "@/lib/presentation/protocol";
import type { AnalyticsArgs } from "../reader-contracts";
import { DEFAULT_LIMIT, isTimeDimension, type AvailableMetric, type MetricKey } from "./catalog";
import { percentChange, share, subtract, sum } from "./decimal";
import type { ResolvedPeriod } from "./periods";

/**
 * Step 1b: turns the assistant_analytics function's result into (1) one compact evidence fact for the planner, with
 * every number already computed (totals, differences, percentage changes, shares, ranks), and (2) datasets in the
 * presentation protocol's own shapes (scalar, series, distribution, records), each with the validated query and the
 * resolved period beside it, so text, a chart or a table can show the same result without computing anything.
 * Pure: no database, no model, no clock.
 */

const row = z.object({ key: z.string().nullable().optional(), label: z.string().nullable().optional(), currency: z.string().nullable(), n: z.number(), total: z.number().nullable(),
  value: z.number().nullable(), partial: z.boolean().optional() });
export const RpcResult = z.object({
  timezone: z.string(), businessSince: z.string(), countedUntil: z.string(), generatedAt: z.string(),
  // Since when the metric's records exist (20261219130000); before that function, the business's creation.
  coveredFrom: z.string().optional(),
  totals: z.array(row), pending: z.array(z.object({ currency: z.string().nullable(), n: z.number(), total: z.number().nullable() })).nullable(),
  excluded: z.object({ draft: z.number(), failed: z.number() }).nullable(), gaps: z.record(z.string(), z.number()),
  groups: z.array(row).nullable(), groupCounts: z.record(z.string(), z.number()).nullable(),
});
export type RpcResult = z.infer<typeof RpcResult>;
type Row = z.infer<typeof row>;

/** A dataset and its id, stable for the same query and period (the turn's dataset key, so the same read is offered once).
 * The query and the resolved period are in the reader's fact; the protocol needs neither to bind or render (§19.16). */
export type AnalyticsDataset = { id: string; dataset: DatasetType };

/** Labels of the keys a group can have: server constants, never stored text (except product and customer names). */
const KEY_LABELS: Record<string, Record<string, string>> = {
  status: Object.fromEntries(Object.entries(ORDER_STATUSES).map(([k, v]) => [k, v.label])),
  channel: { instagram: "Instagram", whatsapp: "WhatsApp", panel: "Paneli", none: "Pa bisedë" },
  customer_kind: { first_time: "Porosia e parë", returning: "Klientë që kthehen" },
  question_status: { open: "Në pritje", answered: "Përgjigjur", dismissed: "Hequr" },
  booking_status: { pending: "Në pritje", confirmed: "E konfirmuar", cancelled: "Anuluar" },
  country: { ...COUNTRY_NAMES, OTHER: "Shtet tjetër", unknown: "Pa shtet të ruajtur" },
};
/** A key's label; a country without a name of its own here is named in Albanian from its ISO code. */
const keyLabel = (group: string, key: string) => KEY_LABELS[group]?.[key]
  ?? (group === "country" && /^[A-Z]{2}$/.test(key) ? new Intl.DisplayNames(["sq"], { type: "region" }).of(key) ?? key : key);
/** Groups labelled by their record's own text (product and customer names, a question as the customer asked it). */
const UNLINKED: Record<string, string> = { product: "Produkt pa lidhje në katalog", customer: "Pa klient", question: "Pyetje" };
const FILTER_KEYS = ["status", "product_id", "customer_id", "channel", "currency", "question_status", "booking_status", "country"];

/**
 * How much of a period the records cover: complete (they existed for all of it), partial (they began inside it) or
 * none (they began after it). Missing coverage is unknown, never zero, and only complete periods are compared.
 */
export type Coverage = "complete" | "partial" | "none";
// A start that is not an instant (the database's "infinity": recording has not begun) covers nothing.
const started = (coveredFrom: string) => Number.isFinite(Date.parse(coveredFrom));
export const coverageOf = (coveredFrom: string, from: string, to: string): Coverage => !started(coveredFrom) ? "none"
  : Date.parse(coveredFrom) <= Date.parse(from) ? "complete" : Date.parse(coveredFrom) >= Date.parse(to) ? "none" : "partial";
const dayIn = (instant: string, timezone: string) => Temporal.Instant.from(instant).toZonedDateTimeISO(timezone).toPlainDate().toString();
const dayLabel = (day: string) => { const [y, m, d] = day.split("-"); return `${Number(d)} ${albanianMonths[Number(m) - 1]} ${y}`; };
const monthLabel = (day: string) => { const [y, m] = day.split("-"); return `${albanianMonths[Number(m) - 1]} ${y}`; };
export const periodLabel = (first: string, last: string) => first === last ? dayLabel(first) : `${dayLabel(first)} – ${dayLabel(last)}`;
/** The current period as counted: a period in progress ends today (in the business time zone), not on its last calendar day. */
export function countedPeriodLabel(period: ResolvedPeriod) {
  if (!period.current.inProgress) return periodLabel(period.current.firstDay, period.current.lastDay);
  const today = Temporal.Instant.from(period.now).toZonedDateTimeISO(period.timezone).toPlainDate().toString();
  return periodLabel(period.current.firstDay, today < period.current.lastDay ? today : period.current.lastDay);
}
const bucketLabel = (group: string, key: string) => group === "month" ? monthLabel(key) : group === "week" ? `java e ${dayLabel(key)}` : dayLabel(key);

/**
 * The subset a query counted, said in its label: a filter the owner asked for (a currency, a status, a channel …) is
 * part of what the number means, so a total "in ALL" or "of confirmed orders" never reads as the whole. Codes are shown
 * as the server keeps them; a customer or product filter says only that it is one.
 */
export function scopeLabel(args: AnalyticsArgs): string {
  const parts = [args.currency && `vetëm ${args.currency}`, args.status && `statusi ${args.status}`, args.channel && `kanali ${args.channel}`,
    args.customer_id && "një klient", args.product_id && "një produkt", args.question_status && `pyetjet ${args.question_status}`,
    args.booking_status && `rezervimet ${args.booking_status}`, args.country && `shteti ${keyLabel("country", args.country)}`].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/**
 * A time bucket as it is shown beside its period's other buckets. Compared with the period before, each position
 * names both dates, since the earlier value belongs to its own date, not to this one; a bucket still under way says
 * "deri tani" and one not reached yet says so, so a future date is never read as observed.
 */
function seriesCategoryLabel(group: string, key: string, at: { previousKey?: string; partial?: boolean; future?: boolean }) {
  const label = bucketLabel(group, key);
  const state = at.future ? " (ende pa ardhur)" : at.partial ? " (deri tani)" : "";
  return `${label}${state}${at.previousKey ? ` · më parë ${bucketLabel(group, at.previousKey)}` : ""}`.slice(0, 200);
}

const datasetId = (parts: unknown) => `an_${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16)}`;
const protocolUnit = (def: AvailableMetric) => def.unit === "money" || def.unit === "money_average" ? "money" as const : "count" as const;
const isMoney = (def: AvailableMetric) => protocolUnit(def) === "money";

type Ranked = { rank: number; key: string; label: string; value: number | null; currency: string | null; share?: number | null; n: number; linked: boolean };

/** Groups of one currency, in the server's order, cut at the limit: competition ranks (1, 2, 2, 4) and whether the next group ties the last one shown. */
function rank(rows: Row[], limit: number, group: string, total: number | null, additive: boolean): { shown: Ranked[]; tieAtCut: boolean } {
  const shown = rows.slice(0, limit), next = rows[limit];
  const ranked = shown.map((r, i): Ranked => {
    const ahead = shown.slice(0, i).filter(o => o.value !== r.value).length;
    const key = r.key ?? "";
    const linked = !(key === "unlinked" || key === "none") || !(group in UNLINKED);
    return { rank: i === 0 ? 1 : shown[i - 1].value === r.value ? -1 : ahead + 1, key, n: r.n, value: r.value, currency: r.currency,
      label: (group in UNLINKED ? (linked ? r.label ?? (group === "customer" ? "Klient pa emër" : UNLINKED[group]) : UNLINKED[group]) : keyLabel(group, key)),
      linked, ...(additive && total !== null && r.value !== null ? { share: share(r.value, total) } : {}) };
  });
  // A tie keeps the rank of the first group with that value.
  for (let i = 1; i < ranked.length; i++) if (ranked[i].rank === -1) ranked[i].rank = ranked[i - 1].rank;
  return { shown: ranked, tieAtCut: next !== undefined && shown.length > 0 && next.value === shown[shown.length - 1].value };
}

const byCurrency = (rows: Row[]) => {
  const map = new Map<string | null, Row[]>();
  for (const r of rows) map.set(r.currency, [...(map.get(r.currency) ?? []), r]);
  return map;
};

export type BuiltResult = { fact: Record<string, unknown>; complete: boolean; reasons: string[]; datasets: AnalyticsDataset[]; mainId: string };

export function buildResult(input: { metric: MetricKey; def: AvailableMetric; args: AnalyticsArgs; period: ResolvedPeriod; current: RpcResult; previous?: RpcResult; businessId: string }): BuiltResult {
  const { metric, def, args, period, current, previous, businessId } = input;
  const group = args.group_by;
  const money = isMoney(def);
  const limit = args.limit ?? DEFAULT_LIMIT;
  const reasons: string[] = [];
  const gaps = Object.fromEntries(Object.entries(current.gaps).filter(([, n]) => n > 0));
  if (Object.keys(gaps).length) reasons.push(...Object.keys(gaps).map(k => `gap:${k}`));
  // Coverage: since when the records exist (the business's creation, or the later start of what this metric reads).
  const coveredFrom = current.coveredFrom ?? current.businessSince;
  const currentCoverage = coverageOf(coveredFrom, period.current.from,
    Date.parse(current.countedUntil) < Date.parse(period.current.to) ? current.countedUntil : period.current.to);
  const previousCoverage = period.previous ? coverageOf(coveredFrom, period.previous.from, period.previous.to) : undefined;
  if (currentCoverage !== "complete") reasons.push(`coverage_${currentCoverage}`);
  if (previousCoverage && previousCoverage !== "complete") reasons.push(`previous_coverage_${previousCoverage}`);
  const comparable = currentCoverage === "complete" && previousCoverage === "complete";

  // Totals: a count is one number (0 when nothing matched in a covered period, null when nothing of it is covered);
  // money and averages one line per currency.
  const totalOf = (r: RpcResult | undefined, coverage: Coverage | undefined) => !r ? undefined : coverage === "none" ? (money ? [] : null)
    : money ? r.totals.map(t => ({ currency: t.currency, value: t.value, records: t.n })) : r.totals[0]?.value ?? 0;
  const total = totalOf(current, currentCoverage), prevTotal = totalOf(previous, previousCoverage);
  const change = (cur: number | null | undefined, prev: number | null | undefined) => cur === null || cur === undefined || prev === null || prev === undefined
    ? { absolute: null, percent: null, why: "no_value" }
    : { absolute: subtract(cur, prev), percent: percentChange(cur, prev), ...(prev === 0 ? { why: "previous_zero" } : {}) };
  const comparison = previous && period.previous ? {
    from: period.previous.firstDay, to: period.previous.lastDay, comparison: period.previous.applied,
    ...(period.previous.asked !== period.previous.applied ? { asked: period.previous.asked, why: "period_finished_same_span" } : {}),
    ...(period.previous.cutAtElapsed ? { cutAt: period.previous.to } : {}),
    coverage: previousCoverage,
    // Not comparable: the records do not cover the period before (unknown, not zero) or only part of it (its total
    // counts only the observed days); no change is computed from it.
    ...(previousCoverage === "partial" ? { observedFrom: dayIn(coveredFrom, current.timezone) } : {}),
    total: prevTotal,
    change: !comparable ? { absolute: null, percent: null, why: previousCoverage !== "complete" ? `previous_coverage_${previousCoverage}` : `current_coverage_${currentCoverage}` } : money
      ? [...new Set([...(total as { currency: string | null }[]).map(t => t.currency), ...(prevTotal as { currency: string | null }[]).map(t => t.currency)])].sort().map(c => ({ currency: c,
        ...change((total as { currency: string | null; value: number | null }[]).find(t => t.currency === c)?.value ?? (def.unit === "money_average" ? null : 0),
          (prevTotal as { currency: string | null; value: number | null }[]).find(t => t.currency === c)?.value ?? (def.unit === "money_average" ? null : 0)) }))
      : change(total as number, prevTotal as number),
  } : undefined;

  // Groups: a time series (every bucket, in order) or a ranking per currency.
  let groups: Record<string, unknown> | undefined;
  const ranked = new Map<string | null, { shown: Ranked[]; tieAtCut: boolean; of: number }>();
  if (group && current.groups) {
    if (isTimeDimension(group) && !args.sort) {
      const lines = [...byCurrency(current.groups)].map(([currency, rows]) => {
        const prevRows = previous?.groups?.filter(r => r.currency === currency) ?? [];
        return { ...(money ? { currency } : {}), values: rows.map(r => r.value), ...(previous ? { previous: prevRows.map(r => r.value) } : {}) };
      });
      const keys = [...new Set(current.groups.map(r => r.key ?? ""))];
      groups = { step: group, buckets: keys.length, first: keys[0], last: keys[keys.length - 1], series: lines,
        ...(current.groups.some(r => r.partial) ? { partialBuckets: [...new Set(current.groups.filter(r => r.partial).map(r => r.key))] } : {}),
        ...(previous?.groups?.length ? { previousFirst: previous.groups[0].key } : {}) };
    } else {
      const lines = [...byCurrency(current.groups)].map(([currency, rows]) => {
        const totalValue = money ? current.totals.find(t => t.currency === currency)?.value ?? null : current.totals[0]?.value ?? null;
        const result = rank(rows, limit, group, totalValue, def.additive && !isTimeDimension(group));
        const of = current.groupCounts?.[currency ?? ""] ?? rows.length;
        ranked.set(currency, { ...result, of });
        const shownSum = result.shown.every(r => r.value !== null) ? sum(result.shown.map(r => r.value as number)) : null;
        return { ...(money ? { currency } : {}), shown: result.shown.length, of,
          rows: result.shown.map(r => ({ rank: r.rank, label: isTimeDimension(group) ? bucketLabel(group, r.key) : r.label, value: r.value, ...(r.share !== undefined ? { share: r.share } : {}) })),
          ...(result.tieAtCut ? { tieAtCut: true } : {}),
          ...(def.additive && of > result.shown.length && totalValue !== null && shownSum !== null ? { others: { groups: of - result.shown.length, value: subtract(totalValue, shownSum) } } : {}) };
      });
      groups = { by: group, order: args.sort ?? "value_desc", lines };
    }
  }

  const pending = current.pending?.length ? { orders: current.pending.reduce((a, p) => a + p.n, 0), value: current.pending.map(p => ({ currency: p.currency, value: p.total })) } : undefined;
  const excluded = current.excluded && (current.excluded.draft || current.excluded.failed) ? current.excluded : undefined;
  const fact = {
    metric, means: def.label, unit: def.unit, ...(money ? { currencies: "separate, never added together" } : {}),
    ...(def.aggregation === "distinct" ? { counts: "distinct customers: one customer once, however many messages or conversations" } : {}),
    ...(def.evidence === "ai_reading" ? { evidence: "ai_reading: the customer agent's interpretation of messages, not a verified fact or a sale" } : {}),
    period: { kind: period.current.kind, from: period.current.firstDay, to: period.current.lastDay, timezone: current.timezone,
      ...(period.current.inProgress ? { inProgress: true, countedUntil: current.countedUntil } : {}) },
    ...(Object.entries(args).some(([k, v]) => v !== undefined && FILTER_KEYS.includes(k))
      ? { filters: Object.fromEntries(Object.entries(args).filter(([k, v]) => v !== undefined && FILTER_KEYS.includes(k))) } : {}),
    total, ...(comparison ? { previous: comparison } : {}), ...(groups ? { groups } : {}),
    ...(pending ? { awaitingReconciliation: { ...pending, meaning: "sent without a clear answer; not in the total" } } : {}),
    ...(excluded ? { excluded: { ...excluded, meaning: "draft and failed are not orders placed" } } : {}),
    ...(Object.keys(gaps).length ? { gaps } : {}),
    ...(currentCoverage !== "complete" || (previousCoverage && previousCoverage !== "complete") ? { coverage: { recordsFrom: started(coveredFrom) ? dayIn(coveredFrom, current.timezone) : null, current: currentCoverage,
      ...(previousCoverage ? { previous: previousCoverage } : {}),
      meaning: "recordsFrom is when the records are known to be complete (null: not recorded yet, so every value is unknown); otherwise the business's start on Agjenti, or later for what this metric reads); before it a value is unknown, not zero, even where history imported from a channel exists, since that history may be partial; a period not covered whole is never compared" } } : {}),
  };

  // Only a comparable period before reaches the datasets: a change shown from an uncovered or partly covered period would mislead.
  const datasets = buildDatasets({ metric, def, args, period, current, previous: comparable ? previous : undefined, currentCoverage, businessId, ranked,
    ...(previous && period.previous && !comparable && currentCoverage !== "none" ? { uncompared: previousCoverage !== "complete" ? previousCoverage : "complete" as Coverage } : {}),
    complete: !reasons.some(r => r.startsWith("gap:")) && currentCoverage === "complete" });
  return { fact, complete: !reasons.length, reasons, datasets, mainId: datasets[0]?.id ?? datasetId([businessId, args, period.current.from]) };
}

function buildDatasets(input: { metric: MetricKey; def: AvailableMetric; args: AnalyticsArgs; period: ResolvedPeriod; current: RpcResult; previous?: RpcResult; currentCoverage: Coverage; businessId: string;
  ranked: Map<string | null, { shown: Ranked[]; tieAtCut: boolean; of: number }>; complete: boolean; uncompared?: Coverage }): AnalyticsDataset[] {
  const { def, args, period, current, businessId, ranked, previous } = input;
  const group = args.group_by, unit = protocolUnit(def), money = unit === "money";
  const provenance = { reader: "assistant.reader.analytics", businessId, generatedAt: current.generatedAt, timezone: current.timezone, partial: !input.complete,
    ...(def.evidence === "ai_reading" ? { evidence: "ai_interpretation" as const } : {}) };
  // A metric read by the model from conversations says so wherever it is shown, by its evidence class (provenance): the
  // offer gives it to the planner, every component that shows the label shows the badge, and the text form says it.
  const title = `${def.label}${scopeLabel(args)}, ${countedPeriodLabel(period)}`.slice(0, 200);
  // Asked to compare, but the records do not cover both periods: the reason goes with the number, and there is no change.
  const uncompared = input.uncompared ? { previousNote: input.uncompared === "none" ? "Pa krahasim: periudha e mëparshme është para regjistrimeve të plota (e panjohur, jo zero)."
    : input.uncompared === "partial" ? "Pa krahasim: regjistrimet e plota mbulojnë vetëm një pjesë të periudhës së mëparshme." : "Pa krahasim: regjistrimet e plota nisin brenda kësaj periudhe." } : {};
  const out: AnalyticsDataset[] = [];
  const push = (currency: string | null, dataset: unknown) => {
    const parsed = Dataset.safeParse(dataset);
    // A result the protocol cannot hold (more rows than it allows) stays text-only; the fact still carries it.
    if (parsed.success) out.push({ id: datasetId([businessId, args, period.current.from, period.current.to, currency]), dataset: parsed.data });
  };
  const currencies = money ? [...new Set([...current.totals.map(t => t.currency), ...(previous?.totals.map(t => t.currency) ?? [])])].sort() : [null];
  if (!group) {
    if (input.currentCoverage === "none") {
      push(null, { shape: "scalar", provenance, label: title, unit, value: null, note: "Para regjistrimeve të plota të biznesit: vlera nuk dihet (jo zero)." });
      return out;
    }
    if (!currencies.length) push(null, { shape: "scalar", provenance, label: title, unit, value: null, note: "Asnjë vlerë në këtë periudhë." });
    for (const currency of currencies) {
      const value = money ? current.totals.find(t => t.currency === currency)?.value ?? null : current.totals[0]?.value ?? 0;
      const prev = previous ? (money ? previous.totals.find(t => t.currency === currency)?.value ?? null : previous.totals[0]?.value ?? 0) : undefined;
      push(currency, { shape: "scalar", provenance, label: title, unit, ...(currency ? { currency } : {}), value, ...(prev !== undefined ? { previous: prev } : uncompared),
        ...(input.currentCoverage === "partial" ? { note: "Regjistrimet e plota nisin brenda periudhës." } : {}) });
    }
    return out;
  }
  if (!current.groups) return out;
  if (isTimeDimension(group) && !args.sort) {
    for (const [currency, rows] of byCurrency(current.groups)) {
      const prevRows = previous?.groups?.filter(r => r.currency === currency) ?? [];
      const prevValues = rows.map((_, i) => prevRows[i]?.value ?? null);
      if (rows.some(r => r.value !== null && r.value < 0) || prevValues.some(v => v !== null && v < 0)) continue;
      // Buckets after the bucket in progress have not happened yet (the SQL gives them no value).
      const today = Temporal.Instant.from(period.now).toZonedDateTimeISO(period.timezone).toPlainDate().toString();
      push(currency, { shape: "series", provenance, label: title, unit, ...(currency ? { currency } : {}),
        categories: rows.map((r, i) => ({ key: `d${(r.key ?? "").replaceAll("-", "")}`, label: seriesCategoryLabel(group, r.key ?? "", {
          partial: r.partial === true, future: r.value === null && (r.key ?? "") > today,
          ...(previous && prevRows[i]?.key ? { previousKey: prevRows[i].key ?? undefined } : {}) }) })),
        series: [{ key: "current", label: countedPeriodLabel(period), values: rows.map(r => r.value) },
          ...(previous && period.previous ? [{ key: "previous", label: periodLabel(period.previous.firstDay, period.previous.lastDay), tone: "muted", values: prevValues }] : [])] });
    }
    return out;
  }
  for (const [currency, line] of ranked) {
    const rows = line.shown;
    if (group === "product" || group === "customer" || group === "question") {
      const linked = rows.filter(r => r.linked).slice(0, LIMITS.rows);
      // Product rows are the business's own products (unlinked lines are left out above), so they link to their pages;
      // a question's key is not a knowledge entry and a customer has no page. A distinct count per row overlaps.
      push(currency, { shape: "records", provenance, label: title, entity: group === "question" ? "knowledge" : group, total: line.of,
        ...(group === "product" ? { linked: true } : {}),
        ...(def.aggregation === "distinct" && !def.additive ? { note: "Një klient mund të numërohet në disa rreshta; rreshtat nuk mblidhen." } : {}),
        fields: [{ key: "rank", label: "#", type: "count" }, { key: "name", label: group === "product" ? "Produkti" : group === "customer" ? "Klienti" : "Pyetja", type: "text", role: "title" },
          { key: "value", label: def.label, type: unit, ...(currency ? { currency } : {}) }, ...(rows.some(r => r.share !== undefined) ? [{ key: "share", label: "Pjesa", type: "percent" }] : [])],
        rows: linked.map((r, i) => ({ handle: `r${i + 1}`, id: r.key, values: { rank: r.rank, name: r.label.slice(0, 300), value: r.value, ...(r.share !== undefined ? { share: r.share } : {}) } })) });
    } else if (unit === "count" && def.additive && !isTimeDimension(group) && rows.length <= LIMITS.parts && rows.every(r => Number.isInteger(r.value))) {
      // An additive count split by one of its own dimensions puts every item in exactly one part (an order has one
      // status, one channel); only when every part is shown is it a whole that may be drawn as slices.
      push(currency, { shape: "distribution", provenance, label: title, ...(rows.length === line.of && !line.tieAtCut ? { split: "exclusive" } : {}),
        parts: rows.map(r => ({ key: r.key.toLowerCase(), label: r.label.slice(0, 200), tone: "accent", value: r.value })) });
    } else if (rows.every(r => r.value === null || r.value >= 0)) {
      push(currency, { shape: "series", provenance, label: title, unit, ...(currency ? { currency } : {}),
        categories: rows.map((r, i) => ({ key: isTimeDimension(group) ? `d${r.key.replaceAll("-", "")}` : /^[a-z][a-z0-9_]{0,47}$/.test(r.key.toLowerCase()) ? r.key.toLowerCase() : `g${i + 1}`,
          label: (isTimeDimension(group) ? bucketLabel(group, r.key) : r.label).slice(0, 200) })),
        series: [{ key: "current", label: countedPeriodLabel(period), values: rows.map(r => r.value) }] });
    }
  }
  return out;
}
