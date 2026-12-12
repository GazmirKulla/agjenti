import { createServiceSupabase } from "@/lib/supabase/service";
import type { OrdersDefinition, ReportDay } from "./model";

type RawDay = ReportDay & { placedOrders?: unknown };
const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;

/** Daily numbers for the last `range` days and the `range` days before them. */
export async function loadBusinessReport(businessId: string, range: number) {
  const { data, error } = await createServiceSupabase().rpc("business_report", { p_business: businessId, p_days: range });
  if (error || !data) throw new Error("Raporti nuk u ngarkua. Provo përsëri.");
  const report = data as { days: RawDay[]; aiMessagesThisPeriod: number; timezone?: string; generatedAt?: string; ordersDefinition?: string };
  if (!Array.isArray(report.days) || !report.days.every(day => typeof day.day === "string"
    && [day.inbound, day.aiReplies, day.orders, day.bookings, day.customers].every(n => Number.isSafeInteger(n) && n >= 0)))
    throw new Error("Të dhënat e raportit janë të pavlefshme.");
  // Orders placed, the shared definition, when the function gives them for every day; otherwise the records created
  // (a function older than 20261220120000), named as such by `ordersDefinition`.
  const placed = report.ordersDefinition === "placed" && report.days.every(day => count(day.placedOrders) && count(day.ordersAwaitingReconciliation) && count(day.ordersNotPlaced));
  const ordersDefinition: OrdersDefinition = placed ? "placed" : "recorded";
  const days: ReportDay[] = report.days.map(({ placedOrders, ...day }) => placed
    ? { ...day, orders: placedOrders as number }
    : { day: day.day, inbound: day.inbound, aiReplies: day.aiReplies, orders: day.orders, bookings: day.bookings, customers: day.customers });
  // Older deployments must not claim a business timezone that their RPC did not use.
  return { days, aiMessagesThisPeriod: Number(report.aiMessagesThisPeriod ?? 0), ordersDefinition,
    timezone: report.timezone ?? "Europe/Tirane", generatedAt: report.generatedAt ?? null };
}
