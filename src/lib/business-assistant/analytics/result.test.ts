import { describe, expect, it } from "vitest";
import { Temporal } from "temporal-polyfill";
import { Dataset } from "@/lib/presentation/protocol";
import { METRICS, type AvailableMetric, type MetricKey } from "./catalog";
import { percentChange, share, subtract, sum } from "./decimal";
import { resolvePeriod } from "./periods";
import { buildResult, type RpcResult } from "./result";
import type { AnalyticsArgs } from "../reader-contracts";

const BUSINESS = "22222222-2222-4222-8222-222222222222";
const P1 = "44444444-4444-4444-8444-444444444444", P2 = "55555555-5555-4555-8555-555555555555", P3 = "66666666-6666-4666-8666-666666666666";
const NOW = Temporal.Instant.from("2026-12-11T13:30:00Z");
const base: RpcResult = { timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-11T13:30:00Z", generatedAt: "2026-12-11T13:30:00Z",
  totals: [], pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null };
function build(args: AnalyticsArgs, current: Partial<RpcResult>, previous?: Partial<RpcResult>, since?: string) {
  const r = resolvePeriod({ period: args.period, days: args.days, from: args.from, to: args.to }, args.compare ?? "none", "Europe/Tirane", NOW);
  if (!r.ok) throw new Error(r.error);
  return buildResult({ metric: args.metric as MetricKey, def: METRICS[args.metric as MetricKey] as AvailableMetric, args, period: r.period, businessId: BUSINESS,
    current: { ...base, ...(since ? { businessSince: since } : {}), ...current }, ...(previous ? { previous: { ...base, ...previous } } : {}) });
}

describe("exact decimals", () => {
  it("adds, subtracts and rounds without binary error", () => {
    expect(sum([0.1, 0.2])).toBe(0.3);
    expect(subtract(1333.33, 1000.1)).toBe(333.23);
    expect(percentChange(7, 4)).toBe(75);
    expect(percentChange(1, 3)).toBe(-66.7);
    expect(percentChange(2, 3)).toBe(-33.3);
    expect(share(1, 3)).toBe(33.3);
    expect(share(2, 3)).toBe(66.7);
    // Half away from zero, both signs.
    expect(percentChange(1.0005, 1)).toBe(0.1);
    expect(percentChange(0.9995, 1)).toBe(-0.1);
    expect(sum([1e-7, 2e-7])).toBe(3e-7);
  });
  it("has no percentage of nothing", () => {
    expect(percentChange(5, 0)).toBeNull();
    expect(share(0, 0)).toBeNull();
  });
});

describe("the result the planner reads and the datasets presentation binds", () => {
  it("a count with no matches is zero, with a scalar dataset", () => {
    const r = build({ metric: "orders.count", period: "last_week" }, { totals: [] });
    expect(r.fact.total).toBe(0);
    expect(r.datasets.map(d => d.dataset)).toMatchObject([{ shape: "scalar", unit: "count", value: 0 }]);
  });

  it("money with no matches has no value, never zero", () => {
    const r = build({ metric: "orders.average", period: "last_week" }, { totals: [] });
    expect(r.fact.total).toEqual([]);
    expect(r.datasets.map(d => d.dataset)).toMatchObject([{ shape: "scalar", unit: "money", value: null, note: expect.any(String) }]);
  });

  it("a comparison against zero gives the difference and no percentage, and says why", () => {
    const r = build({ metric: "orders.count", period: "this_month", compare: "previous_period" }, { totals: [{ currency: null, n: 3, total: 3, value: 3 }] }, { totals: [] });
    expect(r.fact.previous).toMatchObject({ total: 0, change: { absolute: 3, percent: null, why: "previous_zero" }, comparison: "previous_period", from: "2026-11-01", to: "2026-11-30" });
  });

  it("compares money per currency, a currency present in one period only included", () => {
    const r = build({ metric: "orders.value", period: "this_month", compare: "previous_period" },
      { totals: [{ currency: "ALL", n: 3, total: 4000, value: 4000 }, { currency: "EUR", n: 1, total: 50, value: 50 }] },
      { totals: [{ currency: "ALL", n: 2, total: 1800, value: 1800 }, { currency: "USD", n: 1, total: 10, value: 10 }] });
    expect((r.fact.previous as { change: unknown[] }).change).toEqual([
      { currency: "ALL", absolute: 2200, percent: 122.2 }, { currency: "EUR", absolute: 50, percent: null, why: "previous_zero" }, { currency: "USD", absolute: -10, percent: -100 }]);
    expect(r.datasets.map(d => [d.dataset.shape, (d.dataset as { currency?: string }).currency])).toEqual([["scalar", "ALL"], ["scalar", "EUR"], ["scalar", "USD"]]);
  });

  it("an average compared with a period that had none has no change", () => {
    const r = build({ metric: "orders.average", period: "this_month", compare: "previous_period" }, { totals: [{ currency: "ALL", n: 3, total: 4000, value: 1333.33 }] }, { totals: [] });
    expect((r.fact.previous as { change: unknown[] }).change).toEqual([{ currency: "ALL", absolute: null, percent: null, why: "no_value" }]);
  });

  it("ranks with competition ranks, marks a tie at the cut, and accounts for the groups not shown", () => {
    const groups = [{ key: P1, label: "Puzzle", currency: null, n: 2, total: 5, value: 5 }, { key: P2, label: "Filxhan", currency: null, n: 2, total: 3, value: 3 },
      { key: P3, label: "Kuti", currency: null, n: 1, total: 3, value: 3 }];
    const r = build({ metric: "items.units", period: "this_month", group_by: "product", sort: "value_desc", limit: 2 }, { totals: [{ currency: null, n: 5, total: 12, value: 12 }], groups, groupCounts: { "": 4 } });
    const line = (r.fact.groups as { lines: Record<string, unknown>[] }).lines[0];
    expect(line).toMatchObject({ shown: 2, of: 4, tieAtCut: true, rows: [{ rank: 1, label: "Puzzle", value: 5, share: 41.7 }, { rank: 2, label: "Filxhan", value: 3, share: 25 }],
      others: { groups: 2, value: 4 } });
    const records = r.datasets[0].dataset;
    expect(records).toMatchObject({ shape: "records", entity: "product", total: 4, rows: [{ handle: "r1", id: P1, values: { rank: 1, name: "Puzzle", value: 5 } }, { handle: "r2", id: P2 }] });
    expect(Dataset.safeParse(records).success).toBe(true);
  });

  it("equal values share a rank: 1, 1, 3", () => {
    const groups = [{ key: P1, label: "A", currency: null, n: 1, total: 2, value: 2 }, { key: P2, label: "B", currency: null, n: 1, total: 2, value: 2 }, { key: P3, label: "C", currency: null, n: 1, total: 1, value: 1 }];
    const r = build({ metric: "orders.count", period: "this_month", group_by: "customer" }, { totals: [{ currency: null, n: 5, total: 5, value: 5 }], groups, groupCounts: { "": 3 } });
    expect((r.fact.groups as { lines: { rows: { rank: number }[] }[] }).lines[0].rows.map(x => x.rank)).toEqual([1, 1, 3]);
  });

  it("names orders' delivery countries in Albanian, one the order kept none for as unknown", () => {
    const groups = [{ key: "AL", label: null, currency: null, n: 5, total: 5, value: 5 }, { key: "DE", label: null, currency: null, n: 2, total: 2, value: 2 },
      { key: "OTHER", label: null, currency: null, n: 1, total: 1, value: 1 }, { key: "unknown", label: null, currency: null, n: 1, total: 1, value: 1 }];
    const r = build({ metric: "orders.count", period: "this_month", group_by: "country" }, { totals: [{ currency: null, n: 9, total: 9, value: 9 }], groups, groupCounts: { "": 4 } });
    expect((r.fact.groups as { lines: { rows: { label: string }[] }[] }).lines[0].rows.map(x => x.label)).toEqual(["Shqipëri", "Gjermani", "Shtet tjetër", "Pa shtet të ruajtur"]);
  });

  it("keeps a group without a catalog product out of the records rows (no id), but in the ranking and the total", () => {
    const groups = [{ key: "unlinked", label: null, currency: null, n: 1, total: 3, value: 3 }, { key: P1, label: "Puzzle", currency: null, n: 1, total: 2, value: 2 }];
    const r = build({ metric: "items.units", period: "this_month", group_by: "product" }, { totals: [{ currency: null, n: 2, total: 5, value: 5 }], groups, groupCounts: { "": 2 } });
    expect((r.fact.groups as { lines: { rows: { label: string }[] }[] }).lines[0].rows.map(x => x.label)).toEqual(["Produkt pa lidhje në katalog", "Puzzle"]);
    expect((r.datasets[0].dataset as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it("a time series keeps every bucket in order, aligns the previous period by position and marks partial buckets", () => {
    const day = (key: string, value: number, partial = false) => ({ key, currency: null, n: value, total: value, value, partial });
    const r = build({ metric: "orders.count", period: "last_n_days", days: 3, group_by: "day", compare: "previous_period" },
      { totals: [{ currency: null, n: 3, total: 3, value: 3 }], groups: [day("2026-12-09", 1), day("2026-12-10", 0), day("2026-12-11", 2)] },
      { totals: [{ currency: null, n: 4, total: 4, value: 4 }], groups: [day("2026-12-06", 4), day("2026-12-07", 0), day("2026-12-08", 0)] });
    expect(r.fact.groups).toMatchObject({ step: "day", buckets: 3, first: "2026-12-09", last: "2026-12-11", series: [{ values: [1, 0, 2], previous: [4, 0, 0] }], previousFirst: "2026-12-06" });
    const series = r.datasets[0].dataset;
    expect(series).toMatchObject({ shape: "series", categories: [{ key: "d20261209", label: "9 dhjetor 2026 · më parë 6 dhjetor 2026" }, { key: "d20261210" }, { key: "d20261211" }],
      series: [{ key: "current", values: [1, 0, 2] }, { key: "previous", tone: "muted", values: [4, 0, 0] }] });
    expect(Dataset.safeParse(series).success).toBe(true);
  });

  it("a week compared with the last: future days say they have not come, today says so far, and each point names the earlier date (B17)", () => {
    // Friday 11 December: Saturday and Sunday have not come; the SQL gives them no value.
    const day = (key: string, value: number | null, partial = false) => ({ key, currency: null, n: value ?? 0, total: value, value, partial });
    const r = build({ metric: "orders.count", period: "this_week", group_by: "day", compare: "previous_period" },
      { totals: [{ currency: null, n: 21, total: 21, value: 21 }], groups: [day("2026-12-07", 3), day("2026-12-08", 7), day("2026-12-09", 7), day("2026-12-10", 3),
        day("2026-12-11", 1, true), day("2026-12-12", null), day("2026-12-13", null)] },
      { totals: [{ currency: null, n: 12, total: 12, value: 12 }], groups: ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map(k => day(k, 2)) });
    const series = r.datasets[0].dataset as { categories: { label: string }[]; series: { key: string; values: (number | null)[] }[] };
    expect(series.categories.map(c => c.label)).toEqual([
      "7 dhjetor 2026 · më parë 30 nëntor 2026", "8 dhjetor 2026 · më parë 1 dhjetor 2026", "9 dhjetor 2026 · më parë 2 dhjetor 2026", "10 dhjetor 2026 · më parë 3 dhjetor 2026",
      "11 dhjetor 2026 (deri tani) · më parë 4 dhjetor 2026", "12 dhjetor 2026 (ende pa ardhur) · më parë 5 dhjetor 2026", "13 dhjetor 2026 (ende pa ardhur) · më parë 6 dhjetor 2026"]);
    // A future day is never drawn as observed: it has no current value.
    expect(series.series[0].values.slice(5)).toEqual([null, null]);
    expect(Dataset.safeParse(series).success).toBe(true);
  });

  it("asked to compare with a period the records do not cover: no previous value, the reason in its place", () => {
    const r = build({ metric: "orders.count", period: "this_month", compare: "previous_period" },
      { totals: [{ currency: null, n: 31, total: 31, value: 31 }] }, { totals: [{ currency: null, n: 0, total: 0, value: 0 }] }, "2026-11-15T11:58:00Z");
    const scalar = r.datasets[0].dataset as { previous?: number; previousNote?: string };
    expect(scalar.previous).toBeUndefined();
    expect(scalar.previousNote).toContain("vetëm një pjesë");
  });

  it("names the subset a filter counted in the label, so it never reads as the whole", () => {
    const r = build({ metric: "orders.value", period: "this_month", currency: "ALL", status: "confirmed" }, { totals: [{ currency: "ALL", n: 3, total: 4000, value: 4000 }] });
    expect((r.datasets[0].dataset as { label: string }).label).toMatch(/^Vlera e porosive \(vetëm ALL, statusi confirmed\), /);
    const whole = build({ metric: "orders.value", period: "this_month" }, { totals: [{ currency: "ALL", n: 3, total: 4000, value: 4000 }] });
    expect((whole.datasets[0].dataset as { label: string }).label).toMatch(/^Vlera e porosive, /);
  });

  it("a money series is one dataset per currency", () => {
    const g = (key: string, currency: string, value: number) => ({ key, currency, n: 1, total: value, value, partial: false });
    const r = build({ metric: "orders.value", period: "range", from: "2026-11-01", to: "2026-12-31", group_by: "month" },
      { totals: [{ currency: "ALL", n: 4, total: 5800, value: 5800 }, { currency: "EUR", n: 2, total: 70, value: 70 }],
        groups: [g("2026-11-01", "ALL", 1800), g("2026-12-01", "ALL", 4000), g("2026-11-01", "EUR", 20), g("2026-12-01", "EUR", 50)] });
    expect(r.datasets.map(d => [(d.dataset as { currency?: string }).currency, (d.dataset as { series: { values: number[] }[] }).series[0].values])).toEqual([["ALL", [1800, 4000]], ["EUR", [20, 50]]]);
    expect(r.datasets.every(d => Dataset.safeParse(d.dataset).success)).toBe(true);
    expect(new Set(r.datasets.map(d => d.id)).size).toBe(2);
  });

  it("status groups become a distribution with the status model's labels", () => {
    const r = build({ metric: "orders.count", period: "this_month", group_by: "status" }, { totals: [{ currency: null, n: 5, total: 5, value: 5 }],
      groups: [{ key: "confirmed", currency: null, n: 3, total: 3, value: 3 }, { key: "submitted", currency: null, n: 2, total: 2, value: 2 }], groupCounts: { "": 2 } });
    expect(r.datasets[0].dataset).toMatchObject({ shape: "distribution", parts: [{ key: "confirmed", label: "E konfirmuar", value: 3 }, { key: "submitted", label: "E përcjellë", value: 2 }] });
  });

  it("Phase 4a: a status split shown whole is exclusive (slices allowed); cut at the limit it is not a whole", () => {
    const g = (key: string, value: number) => ({ key, currency: null, n: value, total: value, value });
    const whole = build({ metric: "orders.count", period: "this_month", group_by: "status" }, { totals: [{ currency: null, n: 5, total: 5, value: 5 }],
      groups: [g("confirmed", 3), g("submitted", 2)], groupCounts: { "": 2 } });
    expect(whole.datasets[0].dataset).toMatchObject({ shape: "distribution", split: "exclusive" });
    const cut = build({ metric: "orders.count", period: "this_month", group_by: "status", limit: 1 } as AnalyticsArgs, { totals: [{ currency: null, n: 5, total: 5, value: 5 }],
      groups: [g("confirmed", 3), g("submitted", 2)], groupCounts: { "": 2 } });
    expect(cut.datasets[0].dataset).toMatchObject({ shape: "distribution" });
    expect((cut.datasets[0].dataset as { split?: string }).split).toBeUndefined();
  });

  it("Phase 4a: distinct customers per product overlap, an AI reading says so, products link to their pages", () => {
    const r = build({ metric: "products.requested", period: "this_month", group_by: "product" }, { totals: [{ currency: null, n: 4, total: 4, value: 4 }],
      groups: [{ key: P1, label: "Puzzle", currency: null, n: 3, total: 3, value: 3 }, { key: P2, label: "Kupë", currency: null, n: 2, total: 2, value: 2 }], groupCounts: { "": 2 } });
    const d = r.datasets[0].dataset as { shape: string; linked?: true; note?: string; provenance: { evidence?: string }; fields: { key: string; role?: string }[] };
    expect(d).toMatchObject({ shape: "records", entity: "product", linked: true, provenance: { evidence: "ai_interpretation" } });
    expect(d.note).toContain("disa rreshta");
    expect(d.fields.find(f => f.key === "name")?.role).toBe("title");
    expect(Dataset.safeParse(d).success).toBe(true);
    // Customers have no page of their own: never linked.
    const c = build({ metric: "orders.count", period: "this_month", group_by: "customer" }, { totals: [{ currency: null, n: 2, total: 2, value: 2 }],
      groups: [{ key: P3, label: "Ana", currency: null, n: 2, total: 2, value: 2 }], groupCounts: { "": 1 } });
    expect((c.datasets[0].dataset as { linked?: true }).linked).toBeUndefined();
  });

  it("says what is incomplete: gaps, orders awaiting reconciliation, exclusions, a period before partly covered", () => {
    const r = build({ metric: "orders.value", period: "this_month", compare: "previous_period" },
      { totals: [{ currency: "ALL", n: 3, total: 4000, value: 4000 }], gaps: { ordersWithoutValue: 1 }, pending: [{ currency: "ALL", n: 1, total: 700 }], excluded: { draft: 1, failed: 1 } },
      { totals: [{ currency: "ALL", n: 1, total: 500, value: 500 }] }, "2026-11-20T00:00:00Z");
    expect(r.complete).toBe(false);
    expect(r.reasons).toEqual(["gap:ordersWithoutValue", "previous_coverage_partial"]);
    expect(r.fact).toMatchObject({ gaps: { ordersWithoutValue: 1 }, awaitingReconciliation: { orders: 1, value: [{ currency: "ALL", value: 700 }] }, excluded: { draft: 1, failed: 1 },
      coverage: { recordsFrom: "2026-11-20", current: "complete", previous: "partial" }, period: { inProgress: true } });
    // November is observed from the 20th only: its total is what was recorded, and no change is computed from it.
    expect((r.fact as { previous: unknown }).previous).toMatchObject({ coverage: "partial", observedFrom: "2026-11-20", total: [{ currency: "ALL", value: 500 }],
      change: { absolute: null, percent: null, why: "previous_coverage_partial" } });
    // The dataset carries no period before, so nothing can render a change; the gap makes it partial.
    expect(r.datasets[0].dataset).not.toHaveProperty("previous");
    expect(r.datasets[0].dataset.provenance.partial).toBe(true);
  });

  it("missing history is unknown, not zero; a covered empty period is a known zero", () => {
    // The records begin after the whole period: nothing is known about it.
    const none = build({ metric: "orders.count", period: "last_month" }, { totals: [] }, undefined, "2026-12-05T10:00:00Z");
    expect(none.reasons).toEqual(["coverage_none"]);
    expect(none.fact).toMatchObject({ total: null, coverage: { recordsFrom: "2026-12-05", current: "none" } });
    expect(none.datasets[0].dataset).toMatchObject({ shape: "scalar", value: null, note: expect.stringContaining("nuk dihet (jo zero)") });
    expect(none.datasets[0].dataset.provenance.partial).toBe(true);
    // A previous period wholly before the records: unknown total, no change.
    const before = build({ metric: "orders.count", period: "this_month", compare: "previous_period" }, { totals: [{ currency: null, n: 3, total: 3, value: 3 }] }, { totals: [] }, "2026-11-30T23:00:00Z");
    expect((before.fact as { previous: unknown }).previous).toMatchObject({ coverage: "none", total: null, change: { percent: null, why: "previous_coverage_none" } });
    expect(before.datasets[0].dataset).not.toHaveProperty("previous");
    // The records begin inside the current period: counted, labelled partial, not compared.
    const started = build({ metric: "orders.count", period: "this_month", compare: "previous_period" }, { totals: [{ currency: null, n: 2, total: 2, value: 2 }] }, { totals: [] }, "2026-12-05T10:00:00Z");
    expect(started.reasons).toEqual(["coverage_partial", "previous_coverage_none"]);
    expect(started.datasets[0].dataset).toMatchObject({ value: 2, note: expect.stringContaining("nisin brenda") });
    expect(started.datasets[0].dataset.provenance.partial).toBe(true);
    // Fully covered and empty: zero is a fact, and the change from it has no percentage.
    const zero = build({ metric: "orders.count", period: "this_month", compare: "previous_period" }, { totals: [{ currency: null, n: 4, total: 4, value: 4 }] }, { totals: [] });
    expect(zero.complete).toBe(true);
    expect((zero.fact as { previous: unknown }).previous).toMatchObject({ coverage: "complete", total: 0, change: { absolute: 4, percent: null, why: "previous_zero" } });
    expect(zero.datasets[0].dataset).toMatchObject({ value: 4, previous: 0 });
  });

  it("customer questions: distinct customers, records of questions", () => {
    const q = build({ metric: "questions.customers", period: "this_month", group_by: "question", sort: "value_desc" }, { coveredFrom: "2026-11-30T23:00:00Z",
      totals: [{ currency: null, n: 4, total: 2, value: 2 }], groupCounts: { "": 2 },
      groups: [{ key: P1, label: "A e keni në të kuqe?", currency: null, n: 3, total: 2, value: 2 }, { key: P2, label: "Sa kushton dërgesa?", currency: null, n: 1, total: 1, value: 1 }] });
    expect(q.complete).toBe(true);
    expect(q.fact).toMatchObject({ total: 2, counts: expect.stringContaining("distinct customers"),
      groups: { lines: [{ rows: [{ rank: 1, label: "A e keni në të kuqe?", value: 2 }, { rank: 2, label: "Sa kushton dërgesa?", value: 1 }] }] } });
    // Not additive (one customer can ask both): no shares, no "others", no distribution.
    expect(JSON.stringify(q.fact)).not.toContain("share");
    expect(q.datasets[0].dataset).toMatchObject({ shape: "records", entity: "knowledge", rows: [{ id: P1, values: { name: "A e keni në të kuqe?", value: 2 } }, { id: P2 }] });
  });

  it("an AI-read metric says so by its evidence class, once: not in its label, but in the offer, the card and the text", async () => {
    const r = build({ metric: "products.requested", period: "this_month" }, { totals: [{ currency: null, n: 4, total: 4, value: 4 }] });
    const d = r.datasets[0].dataset as Extract<Dataset, { shape: "scalar" }>;
    expect(d.provenance.evidence).toBe("ai_interpretation");
    expect(d.label).not.toContain("interpretim");
    const { describeOffer } = await import("../reader-datasets");
    expect(describeOffer({ [r.datasets[0].id]: d })[0]).toMatchObject({ evidence: "ai_interpretation" });
    const { surfaceText } = await import("@/lib/presentation/text");
    const surface = { type: "surface", version: 2, root: "m", components: [{ id: "m", type: "metric", data: "x", delta: false }], data: { x: d } } as unknown as Parameters<typeof surfaceText>[0];
    const text = surfaceText(surface);
    expect(text.match(/interpretim i AI-së/g)).toHaveLength(1);
  });

  it("reads a metric whose recording has not begun (coveredFrom infinity) as unknown, never zero, without failing", () => {
    // Product interest before its first recorded turn: the database answers coveredFrom "infinity".
    for (const metric of ["products.presented", "products.referenced", "products.requested"]) {
      const r = build({ metric, period: "last_n_days", days: 30, product_id: P1 } as AnalyticsArgs, { coveredFrom: "infinity", totals: [] });
      expect(r.fact).toMatchObject({ total: null, coverage: { current: "none", recordsFrom: null } });
      expect(r.complete).toBe(false);
      expect(r.datasets.every(d => Dataset.safeParse(d.dataset).success)).toBe(true);
      const ranked = build({ metric, period: "this_month", group_by: "product", sort: "value_desc" } as AnalyticsArgs, { coveredFrom: "infinity", totals: [], groups: [] },
        { coveredFrom: "infinity", totals: [] });
      expect(ranked.fact).toMatchObject({ coverage: { current: "none", recordsFrom: null } });
    }
  });

  it("labels a period in progress up to today, and a finished period by its whole span", () => {
    const now = build({ metric: "orders.count", period: "this_month" }, { totals: [{ currency: null, n: 3, total: 3, value: 3 }] });
    expect(now.datasets[0].dataset.label).toBe("Porosi të bëra, 1 dhjetor 2026 – 11 dhjetor 2026");
    const last = build({ metric: "orders.count", period: "last_month" }, { totals: [{ currency: null, n: 3, total: 3, value: 3 }] });
    expect(last.datasets[0].dataset.label).toBe("Porosi të bëra, 1 nëntor 2026 – 30 nëntor 2026");
  });

  it("gives the same query the same dataset id, and a different query another", () => {
    const one = build({ metric: "orders.count", period: "last_week" }, { totals: [] });
    const two = build({ metric: "orders.count", period: "last_week" }, { totals: [{ currency: null, n: 1, total: 1, value: 1 }] });
    const other = build({ metric: "orders.count", period: "last_month" }, { totals: [] });
    expect(one.mainId).toBe(two.mainId);
    expect(one.mainId).not.toBe(other.mainId);
    expect(one.mainId).toMatch(/^an_[0-9a-f]{16}$/);
  });

  it("keeps database decimals exact from the JSON text through the arithmetic", () => {
    // The function's JSON as the client parses it: 15 significant digits survive JSON.parse exactly.
    const current = JSON.parse('{"totals":[{"currency":"USD","n":2,"total":12345678901.25,"value":12345678901.25}]}') as Pick<RpcResult, "totals">;
    const previous = JSON.parse('{"totals":[{"currency":"USD","n":1,"total":12345678901.23,"value":12345678901.23}]}') as Pick<RpcResult, "totals">;
    const r = build({ metric: "orders.value", period: "this_month", compare: "previous_period" }, current, previous);
    expect((r.fact.previous as { change: unknown[] }).change).toEqual([{ currency: "USD", absolute: 0.02, percent: 0 }]);
    expect(build({ metric: "orders.value", period: "this_month", compare: "previous_period" }, { totals: [{ currency: "ALL", n: 2, total: 0.3, value: 0.3 }] },
      { totals: [{ currency: "ALL", n: 1, total: 0.1, value: 0.1 }] }).fact.previous).toMatchObject({ change: [{ absolute: 0.2, percent: 200 }] });
  });

  it("a value beyond JavaScript's exact precision makes the result incomplete, never silently exact", () => {
    const r = build({ metric: "orders.value", period: "this_month" }, { totals: [{ currency: "GBP", n: 1, total: 99999999999999.98, value: 99999999999999.98 }], gaps: { valuesBeyondExactPrecision: 1, ordersWithoutValue: 0 } });
    expect(r.complete).toBe(false);
    expect(r.reasons).toEqual(["gap:valuesBeyondExactPrecision"]);
    expect(r.fact.gaps).toEqual({ valuesBeyondExactPrecision: 1 });
    expect(r.datasets[0].dataset.provenance.partial).toBe(true);
  });

  it("never presents orders awaiting reconciliation as placed: not in the total, the status groups or the datasets", () => {
    const r = build({ metric: "orders.count", period: "this_month", group_by: "status" }, { totals: [{ currency: null, n: 5, total: 5, value: 5 }],
      groups: [{ key: "confirmed", currency: null, n: 3, total: 3, value: 3 }, { key: "submitted", currency: null, n: 2, total: 2, value: 2 }], groupCounts: { "": 2 },
      pending: [{ currency: "ALL", n: 1, total: 700 }] });
    expect(r.fact).toMatchObject({ total: 5, awaitingReconciliation: { orders: 1, meaning: expect.stringContaining("not in the total") } });
    expect(JSON.stringify(r.datasets)).not.toContain("pending_reconciliation");
    expect((r.datasets[0].dataset as { parts: { value: number }[] }).parts.reduce((a, p) => a + p.value, 0)).toBe(5);
  });

  it("gives text, metric, chart and table the same numbers for the same query", () => {
    const day = (key: string, value: number) => ({ key, currency: null, n: value, total: value, value, partial: false });
    const series = build({ metric: "orders.count", period: "last_n_days", days: 3, group_by: "day" }, { totals: [{ currency: null, n: 6, total: 6, value: 6 }], groups: [day("2026-12-09", 1), day("2026-12-10", 3), day("2026-12-11", 2)] });
    const scalar = build({ metric: "orders.count", period: "last_n_days", days: 3 }, { totals: [{ currency: null, n: 6, total: 6, value: 6 }] });
    const chart = series.datasets[0].dataset as { series: { values: number[] }[] };
    expect(chart.series[0].values.reduce((a, b) => a + b, 0)).toBe(scalar.fact.total);
    expect((series.fact.groups as { series: { values: number[] }[] }).series[0].values).toEqual(chart.series[0].values);
    expect((scalar.datasets[0].dataset as { value: number }).value).toBe(scalar.fact.total);
    const groups = [{ key: P1, label: "Puzzle", currency: "ALL", n: 2, total: 1500.5, value: 1500.5 }, { key: P2, label: "Filxhan", currency: "ALL", n: 1, total: 500.25, value: 500.25 }];
    const table = build({ metric: "items.value", period: "this_month", group_by: "product" }, { totals: [{ currency: "ALL", n: 3, total: 2000.75, value: 2000.75 }], groups, groupCounts: { ALL: 2 } });
    const rows = (table.fact.groups as { lines: { rows: { value: number; share: number }[] }[] }).lines[0].rows;
    const records = table.datasets[0].dataset as unknown as { rows: { values: { value: number; share: number } }[] };
    expect(records.rows.map(r => r.values.value)).toEqual(rows.map(r => r.value));
    expect(records.rows.map(r => r.values.share)).toEqual(rows.map(r => r.share));
    expect(rows.reduce((a, r) => a + r.value, 0)).toBeCloseTo((table.fact.total as { value: number }[])[0].value, 10);
  });
});
