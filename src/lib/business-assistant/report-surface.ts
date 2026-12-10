/**
 * The order report as a presentation surface: the orders, inbound messages and new customers of the period, each
 * against the period before it, and the daily orders as a chart. Every number comes from the one report the reply
 * already reads (business_report returns both periods); the layout is chosen here, by code, not by a model.
 *
 * Off unless the business is listed in ASSISTANT_SURFACES (business ids, comma-separated): a server setting, no
 * migration. Without it, or if the surface does not pass validation, the reply keeps its version 1 chart.
 */
import type { ReportDay, ReportRange } from "@/lib/reports/model";
import { metricChart, summarize } from "@/lib/reports/model";
import { SURFACE_VERSION, type Surface } from "@/lib/presentation/protocol";
import { readSurface } from "@/lib/presentation/validate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether this business sees report surfaces. Format check only: an entry that is not a business id is ignored. */
export function surfacesEnabled(businessId: string, setting = process.env.ASSISTANT_SURFACES): boolean {
  if (!setting) return false;
  return setting.split(",").map(v => v.trim().toLowerCase()).filter(v => UUID.test(v)).includes(businessId.toLowerCase());
}

type Report = { days: ReportDay[]; timezone: string; generatedAt: string };

/** The surface for an order report, or null when it does not validate (then the caller keeps the plain chart). */
export function orderReportSurface(businessId: string, report: Report, range: ReportRange, kind: "line" | "bar"): Surface | null {
  const provenance = { reader: "reports.business_report", businessId, generatedAt: report.generatedAt, timezone: report.timezone, partial: false };
  const period = `${range} ditë`;
  const scalar = (metric: "orders" | "inbound" | "customers", label: string) => {
    const s = summarize(report.days, range, metric);
    return { shape: "scalar" as const, provenance, label: `${label} (${period})`, unit: "count" as const, value: s.total, previous: s.previous };
  };
  const orders = summarize(report.days, range, "orders");
  const chart = metricChart(orders, "Porosi të krijuara", report.timezone, kind);
  const surface: Surface = {
    type: "surface", version: SURFACE_VERSION, root: "root",
    components: [
      { id: "root", type: "stack", direction: "vertical", children: ["totals", "trend", "note"] },
      { id: "totals", type: "grid", columns: 3, children: ["orders", "inbound", "customers"] },
      { id: "orders", type: "metric", data: "orders", delta: true },
      { id: "inbound", type: "metric", data: "inbound", delta: true },
      { id: "customers", type: "metric", data: "customers", delta: true },
      { id: "trend", type: "chart", data: "daily_orders", kind },
      { id: "note", type: "prose", text: `${chart.note} Ndryshimi krahasohet me ${period}t para tyre.` },
    ],
    data: {
      orders: scalar("orders", "Porosi"),
      inbound: scalar("inbound", "Mesazhe hyrëse"),
      customers: scalar("customers", "Klientë të rinj"),
      daily_orders: { shape: "series", provenance, label: chart.title, unit: "count",
        // Keys in the surface's form (days start with a digit); the labels keep the dates.
        categories: chart.categories.map((c, i) => ({ key: `d${i + 1}`, label: c.label })),
        series: chart.series.map(s => ({ key: s.key, label: s.label, values: s.values })) },
    },
  };
  return readSurface(surface, businessId).ok ? surface : null;
}
