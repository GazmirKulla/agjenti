/**
 * The order report as a presentation surface: the orders, inbound messages and new customers of the period, each
 * against the period before it, and the daily orders as a chart. Every number comes from the one report the reply
 * already reads (business_report returns both periods); the layout is chosen here, by code, not by a model.
 *
 * Off unless a platform admin switches it on for the business (Bizneset → Lejet → "Raporti i përbërë",
 * businesses.assistant_surfaces). Off, or if the surface does not pass validation, the reply keeps its version 1 chart.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrdersDefinition, ReportDay, ReportRange } from "@/lib/reports/model";
import { metricChart, ORDERS_LABEL, summarize } from "@/lib/reports/model";
import { SURFACE_VERSION, type Surface } from "@/lib/presentation/protocol";
import { readSurface } from "@/lib/presentation/validate";
import { createServiceSupabase } from "@/lib/supabase/service";
import { albanianDate } from "@/lib/dates/albanian-date";
import { READER_SWITCHES, type ReaderSwitches } from "./reader-contracts";

/** Whether this business sees report surfaces. A failed read, or a database without the migration (no column),
 * reads as off: the reply keeps the plain chart. */
export async function surfacesEnabled(db: SupabaseClient, businessId: string): Promise<boolean> {
  const read = await Promise.resolve().then(() => db.from("businesses").select("assistant_surfaces").eq("id", businessId).maybeSingle())
    .catch(() => null);
  return !!read && !read.error && (read.data as { assistant_surfaces?: unknown } | null)?.assistant_surfaces === true;
}

/**
 * How the Assistant presents this business's numbers: composed surfaces (assistant_surfaces), the analytics reader
 * (assistant_analytics) and the business's own time zone. A failed read is everything off and no time zone: the
 * Assistant then keeps today's replies and the panel never guesses a zone.
 */
export async function assistantDisplay(db: SupabaseClient, businessId: string): Promise<{ surfaces: boolean; analytics: boolean; timezone?: string; switches: ReaderSwitches }> {
  // The reader switches come with the same row, so the planner's catalog says which sources are on without another read.
  const read = await Promise.resolve().then(() => db.from("businesses").select(["assistant_surfaces", "timezone", ...READER_SWITCHES].join(",")).eq("id", businessId).maybeSingle())
    .catch(() => null);
  const row = !!read && !read.error ? read.data as Record<string, unknown> | null : null;
  return { surfaces: row?.assistant_surfaces === true, analytics: row?.assistant_analytics === true,
    ...(typeof row?.timezone === "string" && row.timezone ? { timezone: row.timezone } : {}),
    switches: row ? Object.fromEntries(READER_SWITCHES.map(key => [key, row[key] === true])) as NonNullable<ReaderSwitches> : null };
}

/**
 * Whether the Assistant answers this business's read-only number questions through its readers and composed surfaces
 * (both switches on). Then the fixed shortcuts (the period summary, the daily orders chart) step aside: the composed
 * answer keeps the owner's presentation wishes, the readers' coverage rules and the interactive controls. Off, the
 * shortcuts answer as before (backward compatible).
 */
export async function composedAnswersOn(businessId: string): Promise<boolean> {
  // A client that cannot be made (no service configuration) is the same as a failed read: the shortcuts stay.
  const display = await Promise.resolve().then(() => assistantDisplay(createServiceSupabase(), businessId)).catch(() => ({ surfaces: false, analytics: false }));
  return display.surfaces && display.analytics;
}

/** Whether a business sees composed surfaces, read with the service client (for routes, which may not hold it). */
export const surfacesOn = (businessId: string) => surfacesEnabled(createServiceSupabase(), businessId);

/** coveredFrom: since when the business's records exist (its creation, the analytics coverage rule); absent, all days count. */
type Report = { days: ReportDay[]; timezone: string; generatedAt: string; coveredFrom?: string | null; ordersDefinition?: OrdersDefinition };

/** The business's own day an instant falls on. */
const localDay = (instant: string, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));

/**
 * How much of a run of days the records cover, as the analytics reader says it (analytics/result.ts coverageOf): before
 * the first recorded day nothing is known, which is not zero. The first day itself is covered only from that moment,
 * so a period that begins on it is partial.
 */
export function reportCoverage(days: string[], coveredFrom: string | null | undefined, timeZone: string): { coverage: "complete" | "partial" | "none"; fromDay?: string } {
  if (!coveredFrom || !days.length || Number.isNaN(Date.parse(coveredFrom))) return { coverage: "complete" };
  const fromDay = localDay(coveredFrom, timeZone);
  const first = days[0], last = days[days.length - 1];
  return { fromDay, coverage: first > fromDay ? "complete" : last < fromDay ? "none" : "partial" };
}

/** The surface for an order report, or null when it does not validate (then the caller keeps the plain chart). Only a
 * period before that the records cover whole is compared; a day before the records begin is unknown (no value), never 0. */
export function orderReportSurface(businessId: string, report: Report, range: ReportRange, kind: "line" | "bar"): Surface | null {
  const provenance = { reader: "reports.business_report", businessId, generatedAt: report.generatedAt, timezone: report.timezone, partial: false };
  const period = `${range} ditë`;
  const sorted = [...report.days].map(d => d.day).sort();
  const current = reportCoverage(sorted.slice(-range), report.coveredFrom, report.timezone);
  const before = reportCoverage(sorted.slice(-range * 2, -range), report.coveredFrom, report.timezone);
  const comparable = current.coverage === "complete" && before.coverage === "complete" && sorted.length >= range * 2;
  const since = current.fromDay ?? before.fromDay;
  const from = since ? albanianDate(`${since}T12:00:00Z`, "UTC") : "";
  const scalar = (metric: "orders" | "inbound" | "customers", label: string) => {
    const s = summarize(report.days, range, metric);
    return { shape: "scalar" as const, provenance: { ...provenance, partial: current.coverage !== "complete" }, label: `${label} (${period})`, unit: "count" as const,
      value: current.coverage === "none" ? null : s.total, ...(comparable ? { previous: s.previous } : {}),
      ...(current.coverage === "none" ? { note: "Para regjistrimeve të plota të biznesit: vlera nuk dihet (jo zero)." } : current.coverage === "partial" ? { note: `Regjistrimet e plota nisin më ${from}, brenda periudhës.` } : {}) };
  };
  const orders = summarize(report.days, range, "orders");
  const chart = metricChart(orders, ORDERS_LABEL[report.ordersDefinition ?? "recorded"], report.timezone, kind);
  const comparison = comparable ? `Ndryshimi krahasohet me ${period}t para tyre.`
    : `Pa krahasim me ${period}t para tyre: regjistrimet e plota nisin më ${from}; para kësaj vlerat nuk dihen (nuk janë zero), edhe kur ka histori të importuar.`;
  const surface: Surface = {
    type: "surface", version: SURFACE_VERSION, root: "root",
    components: [
      { id: "root", type: "stack", direction: "vertical", children: ["totals", "trend", "note"] },
      { id: "totals", type: "grid", columns: 3, children: ["orders", "inbound", "customers"] },
      { id: "orders", type: "metric", data: "orders", delta: comparable },
      { id: "inbound", type: "metric", data: "inbound", delta: comparable },
      { id: "customers", type: "metric", data: "customers", delta: comparable },
      { id: "trend", type: "chart", data: "daily_orders", kind },
      { id: "note", type: "prose", text: `${chart.note} ${comparison}` },
    ],
    data: {
      orders: scalar("orders", ORDERS_LABEL[report.ordersDefinition ?? "recorded"]),
      inbound: scalar("inbound", "Mesazhe hyrëse"),
      customers: scalar("customers", "Klientë të rinj"),
      daily_orders: { shape: "series", provenance: { ...provenance, partial: current.coverage !== "complete" }, label: chart.title, unit: "count",
        // Keys in the surface's form (days start with a digit); the labels keep the dates. A day before the records begin has no value.
        categories: chart.categories.map((c, i) => ({ key: `d${i + 1}`, label: c.label })),
        series: chart.series.map(s => ({ key: s.key, label: s.label, values: s.values.map((v, i) => since && orders.days[i] && orders.days[i].day < since ? null : v) })) },
    },
  };
  return readSurface(surface, businessId).ok ? surface : null;
}
