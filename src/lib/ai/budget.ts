import { createServiceSupabase } from "@/lib/supabase/service";
import { effectiveModel } from "./model-choice";
import type { ModelRole } from "./model-roles";
import type { ModelFailure } from "./model";
import { estimateMicroUsd, usageMicroUsd } from "./pricing";
import { measureAiUsage } from "./usage";

/**
 * A per-business daily model budget around one Model Port call (supabase/migrations/20261208120000_ai_budget.sql).
 * The estimated cost is reserved atomically before the request; afterwards the reservation settles to the measured
 * cost, settles at the estimate when the request may have been billed without a response (timeout, network), or is
 * released when nothing was sent. When the budget cannot be checked the call is not made (fail closed).
 * Evaluation runs never come here: the AIB keeps its own run budget with the same price list.
 */
export type BudgetRefusal = "budget_exhausted" | "budget_unavailable" | "budget_unpriced";
export type BudgetSpec = {
  businessId: string;
  /** One per capability, e.g. "attention.understand". */
  scope: string;
  role: ModelRole;
  /** What the request will send: instructions and input, in characters. */
  inputChars: number;
  maxOutputTokens: number;
  /** The daily limit when the business has no override, in micro-USD. */
  defaultDailyMicroUsd: number;
  /** How long the reservation stays open before it counts as expired (charged at its estimate). */
  ttlSeconds?: number;
};
type Answer = { ok: true } | { ok: false; reason: ModelFailure };

export async function withModelBudget<R extends Answer>(spec: BudgetSpec, call: () => Promise<R>): Promise<R | { ok: false; reason: BudgetRefusal }> {
  const model = await effectiveModel(spec.businessId, spec.role).catch(() => null);
  const estimate = model ? estimateMicroUsd(model, spec.inputChars, spec.maxOutputTokens) : null;
  if (!estimate) return { ok: false, reason: "budget_unpriced" };
  const db = createServiceSupabase();
  const reserved = await db.rpc("reserve_ai_budget", { p_business: spec.businessId, p_scope: spec.scope, p_estimate: estimate,
    p_default_limit: spec.defaultDailyMicroUsd, p_ttl_seconds: spec.ttlSeconds ?? 120 }).then(r => r, () => null);
  const hold = reserved && !reserved.error ? reserved.data as { ok?: boolean; reservation?: string } | null : null;
  if (!hold || typeof hold.ok !== "boolean") return { ok: false, reason: "budget_unavailable" };
  if (!hold.ok || !hold.reservation) return { ok: false, reason: "budget_exhausted" };
  const reservation = hold.reservation;

  let measured: { value: R; usage: Awaited<ReturnType<typeof measureAiUsage>>["usage"] };
  try { measured = await measureAiUsage(spec.businessId, call); }
  catch (error) {
    // Thrown after the request may have left: charge the estimate rather than nothing.
    await close("settle", estimate);
    throw error;
  }
  const { value, usage } = measured;
  if (usage.length) await close("settle", usageMicroUsd(usage) ?? estimate);
  else if (!value.ok && value.reason === "unconfigured") await close("release");
  else await close("settle", estimate);
  return value;

  // A close that fails leaves the reservation to expire, still charged at its estimate: never under-counted.
  async function close(kind: "settle" | "release", actual?: number) {
    const result = await (kind === "settle"
      ? db.rpc("settle_ai_budget", { p_reservation: reservation, p_business: spec.businessId, p_actual: actual })
      : db.rpc("release_ai_budget", { p_reservation: reservation, p_business: spec.businessId })).then(r => r, () => null);
    if (!result || result.error) console.error("[ai.budget] not closed", spec.scope, kind);
  }
}
