import { Temporal } from "temporal-polyfill";
import { createServiceSupabase } from "@/lib/supabase/service";
import { operationActor } from "@/lib/actions/operations/access";
import type { AnalyticsArgs } from "../reader-contracts";
import { isAvailable, METRICS, DEFAULT_LIMIT, type AvailableMetric, type MetricKey } from "./catalog";
import { resolvePeriod, type ResolvedPeriod } from "./periods";
import { buildResult, RpcResult, type BuiltResult } from "./result";

/**
 * Step 1b: runs one validated analytics query for the business the route authorized. The model chose the metric and
 * the period; the server resolves the period in the business's time zone, runs the fixed SQL of that metric
 * (assistant_analytics, service_role only) for the period and, when asked, the period before, and checks the caller's
 * membership again after the read, as the order chart does. A refusal is a code, never a guess or a different metric.
 */
export type AnalyticsScope = { businessId: string; userId: string; accessToken?: string; modules: string[] };
export type AnalyticsOutcome =
  | { status: "read"; built: BuiltResult; period: ResolvedPeriod; ms: number }
  | { status: "not_recorded"; label: string; why: string }
  | { status: "module_off" | "switched_off" | "not_found" | "denied" | "invalid" | "unavailable"; reason: string; ms?: number };

/** Database refusals the function raises, and what the planner is told. */
const RPC_CODES: Record<string, { status: "invalid" | "not_found" | "unavailable"; reason: string }> = {
  analytics_unknown_metric: { status: "invalid", reason: "unknown_metric" }, analytics_invalid_group: { status: "invalid", reason: "invalid_group" },
  analytics_invalid_sort: { status: "invalid", reason: "invalid_sort" }, analytics_invalid_limit: { status: "invalid", reason: "invalid_limit" },
  analytics_invalid_period: { status: "invalid", reason: "invalid_period" }, analytics_invalid_filter: { status: "invalid", reason: "invalid_filter" },
  analytics_filter_not_found: { status: "not_found", reason: "filter_not_found" }, analytics_timezone_changed: { status: "unavailable", reason: "timezone_changed" },
  analytics_unknown_business: { status: "unavailable", reason: "unknown_business" },
};
/** The read is abandoned after this long; the function's queries are bounded by business, period (≤ 366 days) and indexes. */
export const ANALYTICS_TIMEOUT_MS = 8_000;
const FILTER_KEYS = ["status", "product_id", "customer_id", "channel", "currency", "question_status", "booking_status", "lead_status"] as const;

export async function runAnalytics(scope: AnalyticsScope, args: AnalyticsArgs, now = Temporal.Now.instant()): Promise<AnalyticsOutcome> {
  const def = METRICS[args.metric as MetricKey];
  if (!isAvailable(def)) return { status: "not_recorded", label: def.label, why: def.why };
  if (!scope.modules.includes(def.module)) return { status: "module_off", reason: def.module };
  const db = createServiceSupabase();
  const business = await db.from("businesses").select("timezone,assistant_analytics").eq("id", scope.businessId).maybeSingle();
  // A failed read or a missing column means off, so the code can be deployed before the migration.
  if (business.error || !business.data) return business.error ? { status: "switched_off", reason: "assistant_analytics" } : { status: "unavailable", reason: "unknown_business" };
  const row = business.data as { timezone: string | null; assistant_analytics?: boolean };
  if (row.assistant_analytics !== true) return { status: "switched_off", reason: "assistant_analytics" };
  if (!row.timezone) return { status: "unavailable", reason: "no_timezone" };
  const resolved = resolvePeriod({ period: args.period, days: args.days, from: args.from, to: args.to }, args.compare ?? "none", row.timezone, now, args.metric === "bookings.scheduled");
  if (!resolved.ok) return { status: "invalid", reason: resolved.error };
  const period = resolved.period;
  const started = Date.now();
  const filters = Object.fromEntries(FILTER_KEYS.filter(k => args[k] !== undefined).map(k => [k, String(args[k])]));
  const call = (from: string, to: string) => db.rpc("assistant_analytics", { p_business: scope.businessId, p_metric: args.metric, p_from: from, p_to: to,
    p_timezone: row.timezone, p_group: args.group_by ?? null, p_filters: filters, p_sort: args.sort ?? null, p_limit: args.limit ?? DEFAULT_LIMIT })
    .abortSignal(AbortSignal.timeout(ANALYTICS_TIMEOUT_MS));
  const [current, previous] = await Promise.all([call(period.current.from, period.current.to), period.previous ? call(period.previous.from, period.previous.to) : null]);
  const ms = Date.now() - started;
  for (const result of [current, previous]) {
    if (!result?.error) continue;
    const known = RPC_CODES[result.error.message];
    // A read that ran until the abort is a timeout; anything else unknown is a failed read. Never zero.
    return known ? { ...known, ms } : { status: "unavailable", reason: ms >= ANALYTICS_TIMEOUT_MS ? "timeout" : "read_failed", ms };
  }
  const parsed = RpcResult.safeParse(current.data), parsedPrevious = previous ? RpcResult.safeParse(previous.data) : null;
  if (!parsed.success || (parsedPrevious && !parsedPrevious.success)) return { status: "unavailable", reason: "unexpected_result", ms };
  // The read ran with the service key: the caller must still be a member of this business after it, or nothing is shown.
  try { await operationActor(scope.businessId, scope.userId, scope.accessToken); } catch { return { status: "denied", reason: "membership_changed", ms }; }
  if (parsed.data.timezone !== row.timezone) return { status: "unavailable", reason: "timezone_changed", ms };
  const built = buildResult({ metric: args.metric as MetricKey, def: def as AvailableMetric, args, period, current: parsed.data,
    ...(parsedPrevious?.success ? { previous: parsedPrevious.data } : {}), businessId: scope.businessId });
  return { status: "read", built, period, ms };
}
