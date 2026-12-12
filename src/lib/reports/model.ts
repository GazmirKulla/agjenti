import type { ChartData } from "@/lib/charts/model";
/**
 * Daily numbers of one business, as returned by the business_report function. `orders` follows the report's
 * `ordersDefinition`: orders placed (confirmed + submitted, the Assistant analytics' orders.count) once
 * 20261220120000 is applied, every order record created before it. The other order categories stay apart.
 */
export type ReportDay = { day: string; inbound: number; aiReplies: number; orders: number; bookings: number; customers: number;
  ordersAwaitingReconciliation?: number; ordersNotPlaced?: number };
export type OrdersDefinition = "placed" | "recorded";
/** The name of the orders a report counts: one label per definition, the same on every page and reply. */
export const ORDERS_LABEL: Record<OrdersDefinition, string> = { placed: "Porosi të bëra", recorded: "Porosi të krijuara" };
export const ORDERS_HINT: Record<OrdersDefinition, string> = {
  placed: "Porositë e konfirmuara ose të përcjella. Draftet, të dështuarat dhe ato në pritje të verifikimit nuk numërohen.",
  recorded: "Porositë e krijuara, në çdo status.",
};
export type ReportMetric = Exclude<keyof ReportDay, "day" | "ordersAwaitingReconciliation" | "ordersNotPlaced">;
export type MetricSummary = { metric: ReportMetric; total: number; previous: number; change: number | null; days: { day: string; value: number }[] };

export const REPORT_RANGES = [7, 30, 90] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

export function reportRange(value: string | undefined): ReportRange {
  const n = Number(value);
  return (REPORT_RANGES as readonly number[]).includes(n) ? (n as ReportRange) : 30;
}

/** Splits the 2×range days into the current period (last `range` days) and the
 * one before it, and sums each. `change` is null when there is nothing to compare. */
export function summarize(days: ReportDay[], range: number, metric: ReportMetric): MetricSummary {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const current = sorted.slice(-range);
  const before = sorted.slice(-range * 2, -range);
  const total = current.reduce((sum, day) => sum + day[metric], 0);
  const previous = before.reduce((sum, day) => sum + day[metric], 0);
  return {
    metric, total, previous,
    change: previous > 0 ? Math.round(((total - previous) / previous) * 100) : null,
    days: current.map((day) => ({ day: day.day, value: day[metric] })),
  };
}

/** "2026-11-09" → "09.11", the same on the server and in every browser. */
export function shortDate(day: string) {
  const [, month, date] = day.split("-");
  return `${date}.${month}`;
}

export function groupDigits(value: number) {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** One adapter for report pages and Assistant replies; no independently computed chart totals. */
export function metricChart(summary: MetricSummary, label: string, timezone?: string, kind: "line" | "bar" = "bar"): ChartData {
  return { title: label, kind, timezone,
    categories: summary.days.map(d => ({ key: d.day, label: shortDate(d.day) })),
    series: [{ key: summary.metric, label, values: summary.days.map(d => d.value) }],
    note: summary.days.length ? `${summary.days[0].day} – ${summary.days.at(-1)!.day} · ${groupDigits(summary.total)} gjithsej. Nuk janë pagesa.` : "Asnjë e dhënë në këtë periudhë.",
  };
}
