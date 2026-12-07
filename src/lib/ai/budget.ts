import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem } from "@/lib/tracking/system-events";
import type { ModelFailure } from "./model";
import { estimateMicroUsd, usageMicroUsd } from "./pricing";
import { guardAiRequests, type RequestGuard } from "./usage";

/**
 * A per-business daily model budget around one piece of work (supabase/migrations/20261208120000_ai_budget.sql).
 * Every OpenAI request the work makes, a Model Port call or a ranking inside it, is reserved before it is sent, at a
 * ceiling read from the request itself: its body as it will leave (each character counted as a token) and its own
 * output limit, at the price of the model it names. The reservation then settles to the measured cost, settles at the
 * ceiling when the request may have been billed without an answer, or is released when the provider refused it.
 * Once one request is refused, every later request of the same work is refused too, and the work's answer is the
 * refusal: nothing is decided on a context cut short by the budget. When the budget cannot be checked, nothing is
 * sent (fail closed). Evaluation runs never come here: the AIB keeps its own run budget with the same price list.
 */
export type BudgetRefusal = "budget_exhausted" | "budget_unavailable" | "budget_unpriced";
export type BudgetSpec = {
  businessId: string;
  /** One per capability, e.g. "attention.understand". */
  scope: string;
  /** The daily limit when the business has no override, in micro-USD. */
  defaultDailyMicroUsd: number;
  /** How long a reservation stays open before it counts as expired (charged at its ceiling). */
  ttlSeconds?: number;
};
type Answer = { ok: true } | { ok: false; reason: ModelFailure };

export class BudgetRefused extends Error {
  constructor(readonly reason: BudgetRefusal) { super(reason); }
}

/** What one request can cost at most, from what it sends; null without a model, a price or an output limit. */
export function requestCeiling(body: string): number | null {
  let request: { model?: unknown; max_output_tokens?: unknown; max_completion_tokens?: unknown; max_tokens?: unknown };
  try { request = JSON.parse(body); } catch { return null; }
  const limit = [request?.max_output_tokens, request?.max_completion_tokens, request?.max_tokens].find(value => typeof value === "number" && value > 0);
  return typeof request?.model === "string" && typeof limit === "number" ? estimateMicroUsd(request.model, body.length, limit) : null;
}

export async function withModelBudget<R extends Answer>(spec: BudgetSpec, call: () => Promise<R>): Promise<R | { ok: false; reason: BudgetRefusal }> {
  const db = createServiceSupabase();
  let refused: BudgetRefusal | null = null;
  const refuse = (reason: BudgetRefusal): never => { refused ??= reason; throw new BudgetRefused(refused); };

  const guard: RequestGuard = async ({ body }) => {
    if (refused) refuse(refused);
    const ceiling = requestCeiling(body);
    if (!ceiling) return refuse("budget_unpriced");
    const reserved = await db.rpc("reserve_ai_budget", { p_business: spec.businessId, p_scope: spec.scope, p_estimate: ceiling,
      p_default_limit: spec.defaultDailyMicroUsd, p_ttl_seconds: spec.ttlSeconds ?? 120 }).then(r => r, () => null);
    const hold = reserved && !reserved.error ? reserved.data as { ok?: boolean; reservation?: string } | null : null;
    if (!hold || typeof hold.ok !== "boolean") return refuse("budget_unavailable");
    if (!hold.ok || !hold.reservation) return refuse("budget_exhausted");
    const reservation = hold.reservation;
    return async end => {
      if (end === "rejected") return close("release", reservation);
      // An answer with a model the price list does not know is charged at the ceiling rather than at nothing.
      return close("settle", reservation, end === "no_response" ? ceiling : usageMicroUsd([end]) ?? ceiling);
    };
  };

  let value: R;
  try { value = await guardAiRequests(spec.businessId, guard, call); }
  catch (error) {
    if (refused) return { ok: false, reason: refused };
    throw error;
  }
  return refused ? { ok: false, reason: refused } : value;

  // A close that fails leaves the reservation to expire, still charged at its ceiling: never under-counted.
  async function close(kind: "settle" | "release", reservation: string, actual?: number) {
    const result = await (kind === "settle"
      ? db.rpc("settle_ai_budget", { p_reservation: reservation, p_business: spec.businessId, p_actual: actual })
      : db.rpc("release_ai_budget", { p_reservation: reservation, p_business: spec.businessId })).then(r => r, () => null);
    if (!result || result.error)
      await recordSystem("system.ai_budget", "not_closed", { businessId: spec.businessId, reason: `${spec.scope}:${kind}` }).catch(() => undefined);
  }
}
