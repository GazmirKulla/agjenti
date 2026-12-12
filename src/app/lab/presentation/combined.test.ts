import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Temporal } from "temporal-polyfill";
import { PresentationSurface, matching } from "@/components/business-assistant/presentation-surface";
import { METRICS, type AvailableMetric, type MetricKey } from "@/lib/business-assistant/analytics/catalog";
import { resolvePeriod } from "@/lib/business-assistant/analytics/periods";
import { buildResult, type RpcResult } from "@/lib/business-assistant/analytics/result";
import type { AnalyticsArgs } from "@/lib/business-assistant/reader-contracts";
import { composedSurface } from "@/lib/presentation/composition";
import { LAB_BUSINESS } from "@/lib/presentation/lab";
import type { Dataset } from "@/lib/presentation/protocol";

/** Step 1c monetary and coverage semantics (analytics/result.ts) through Phase 3 presentation (one pipeline). */
const NOW = Temporal.Instant.from("2026-12-11T13:30:00Z");
const base: RpcResult = { timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-11T13:30:00Z", generatedAt: "2026-12-11T13:30:00Z",
  totals: [], pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null };
function build(args: AnalyticsArgs, current: Partial<RpcResult>, previous?: Partial<RpcResult>) {
  const r = resolvePeriod({ period: args.period, days: args.days, from: args.from, to: args.to }, args.compare ?? "none", "Europe/Tirane", NOW);
  if (!r.ok) throw new Error(r.error);
  return buildResult({ metric: args.metric as MetricKey, def: METRICS[args.metric as MetricKey] as AvailableMetric, args, period: r.period, businessId: LAB_BUSINESS,
    current: { ...base, ...current }, ...(previous ? { previous: { ...base, ...previous } } : {}) });
}
const render = (dataset: Dataset, component: Record<string, unknown>) => {
  const made = composedSurface({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["c"] }, { id: "c", ...component, data: "d" }] },
    { d: dataset }, LAB_BUSINESS);
  if (!made.ok) throw new Error(JSON.stringify(made.issues));
  return renderToStaticMarkup(createElement(PresentationSurface, { surface: made.surface }));
};

describe("money across currencies", () => {
  const value = build({ metric: "orders.value", period: "this_month" }, { totals: [{ currency: "ALL", n: 20, total: 56950, value: 56950 }, { currency: "EUR", n: 11, total: 363, value: 363 }] });
  const [all, eur] = value.datasets.map(d => d.dataset);
  it("keeps one dataset per currency, never a sum across them", () => {
    expect(value.datasets.map(d => (d.dataset as { currency?: string }).currency)).toEqual(["ALL", "EUR"]);
    expect(render(eur, { type: "metric", delta: false })).toMatch(/363\s*EUR|EUR\s*363/);
  });
  it("an interactive read never moves a money component to another currency", () => {
    expect(matching(eur, [all])).toBeNull();
    expect(matching(eur, [all, eur])).toBe(eur);
    const count = build({ metric: "orders.count", period: "this_month" }, { totals: [{ currency: null, n: 31, total: 31, value: 31 }] }).datasets[0].dataset;
    expect(matching(count, [count])).toBe(count);
  });
  it("lines whose price is in another or unknown currency make the value a lower bound, shown as incomplete, never as the whole", () => {
    const items = build({ metric: "items.value", period: "this_month" }, { totals: [{ currency: "ALL", n: 19, total: 45300, value: 45300 }], gaps: { linesInAnotherCurrency: 11 } });
    expect(items.complete).toBe(false);
    const d = items.datasets[0].dataset;
    expect(d.provenance.partial).toBe(true);
    expect(render(d, { type: "metric", delta: false })).toContain("Nga të dhëna të paplota");
  });
  it("quantities stay complete when money is not", () => {
    const units = build({ metric: "items.units", period: "this_month" }, { totals: [{ currency: null, n: 26, total: 26, value: 26 }] });
    expect(units.complete).toBe(true);
    expect(units.datasets[0].dataset.provenance.partial).toBe(false);
  });
});

describe("coverage", () => {
  it("a period the records do not cover is unknown, not zero, and shows no change", () => {
    const r = build({ metric: "orders.count", period: "last_month", compare: "previous_period" }, { totals: [], coveredFrom: "2026-12-20T00:00:00Z" } as Partial<RpcResult>, { totals: [] });
    const d = r.datasets[0].dataset as Extract<Dataset, { shape: "scalar" }>;
    expect(d.value).toBeNull();
    const html = render(d, { type: "metric", delta: true });
    expect(html).not.toMatch(/>0</);
    expect(html).not.toContain("nga periudha e mëparshme");
  });
  it("a partly covered period keeps its note and shows no percentage against an uncovered one", () => {
    const r = build({ metric: "orders.count", period: "this_month", compare: "previous_period" },
      { totals: [{ currency: null, n: 31, total: 31, value: 31 }], coveredFrom: "2026-12-05T00:00:00Z" } as Partial<RpcResult>, { totals: [] });
    const d = r.datasets[0].dataset as Extract<Dataset, { shape: "scalar" }>;
    expect(d.previous).toBeUndefined();
    expect(d.note).toBe("Regjistrimet e plota nisin brenda periudhës.");
    const html = render(d, { type: "metric", delta: true });
    expect(html).not.toContain("%");
    expect(html).toContain("Regjistrimet e plota nisin brenda periudhës.");
  });
});

describe("interest (AI interpretation)", () => {
  it("is labelled as the AI's interpretation and never drawn as parts of a whole or shares", () => {
    const r = build({ metric: "interest.customers", period: "this_month", group_by: "lead_status" },
      { totals: [{ currency: null, n: 9, total: 9, value: 9 }], groups: [{ key: "new", currency: null, n: 6, total: 6, value: 6 }, { key: "won", currency: null, n: 4, total: 4, value: 4 }], groupCounts: { "": 2 } });
    for (const { dataset } of r.datasets) {
      expect(dataset.label).toContain("(interpretim i AI)");
      expect(dataset.shape).not.toBe("distribution");
      if (dataset.shape === "records") expect(dataset.fields.map(f => f.key)).not.toContain("share");
    }
  });
});

describe("a period in progress (analytics 20261219140000)", () => {
  // The function's rows for "this month" by day on 11 December: the days ahead are null, today is partial.
  const groups = Array.from({ length: 31 }, (_, i) => {
    const key = `2026-12-${String(i + 1).padStart(2, "0")}`;
    return i < 10 ? { key, currency: null, n: 1, total: 1, value: 1, partial: false } : i === 10 ? { key, currency: null, n: 2, total: 2, value: 2, partial: true }
      : { key, currency: null, n: 0, total: 0, value: null, partial: false };
  });
  const result = build({ metric: "orders.count", period: "this_month", group_by: "day" }, { totals: [{ currency: null, n: 12, total: 12, value: 12 }], groups } as Partial<RpcResult>);
  const series = result.datasets.map(d => d.dataset).find(d => d.shape === "series")!;
  it("keeps the days ahead unknown, never zero, in the chart's data", () => {
    expect(series.shape === "series" && series.series[0].values.slice(11).every(v => v === null)).toBe(true);
    expect(render(series, { type: "chart", kind: "line" })).toContain("Porosi");
  });
});
