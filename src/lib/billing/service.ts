import { createServiceSupabase } from "@/lib/supabase/service";
import { cache } from "react";

export type BillingPlan = "free" | "starter" | "professional" | "enterprise";

export type BillingUsage = {
  /** "account": the billing owner's plan, shared by all their businesses. */
  scope: "account" | "business";
  billingUserId: string | null;
  plan: BillingPlan;
  limit: number;
  used: number;
  reserved: number;
  extra: number;
  extraReserved: number;
  available: number;
  periodStart: string;
  periodEnd: string;
  /** End of the paid time of a plan paid with POK; null for Free or a plan set by an administrator. */
  paidUntil: string | null;
};

export const plans: Record<BillingPlan, { name: string; monthlyLimit: number; monthlyPrice: number }> = {
  free: { name: "Free", monthlyLimit: 1_000, monthlyPrice: 0 },
  starter: { name: "Starter", monthlyLimit: 10_000, monthlyPrice: 1_500 },
  professional: { name: "Professional", monthlyLimit: 50_000, monthlyPrice: 5_000 },
  enterprise: { name: "Enterprise", monthlyLimit: 200_000, monthlyPrice: 8_000 },
};

export const loadBillingUsage = cache(async function loadBillingUsage(businessId: string): Promise<BillingUsage> {
  const { data, error } = await createServiceSupabase().rpc("business_allowance", {
    p_business: businessId,
  });
  if (error || !data) {
    console.error("[billing] allowance", error?.message);
    throw new Error("Nuk u ngarkua përdorimi i paketës.");
  }
  const value = data as Record<string, unknown>;
  return {
    scope: value.scope === "account" ? "account" : "business",
    billingUserId: typeof value.billingUserId === "string" ? value.billingUserId : null,
    plan: value.plan as BillingPlan,
    limit: Number(value.limit),
    used: Number(value.used),
    reserved: Number(value.reserved),
    extra: Number(value.extra),
    extraReserved: Number(value.extraReserved),
    available: Number(value.available),
    periodStart: String(value.periodStart),
    periodEnd: String(value.periodEnd),
    paidUntil: typeof value.paidUntil === "string" ? value.paidUntil : null,
  };
});

/** Messages each of the payer's businesses used in the current period. */
export async function loadUsageBreakdown(billingUserId: string, periodStart: string) {
  const db = createServiceSupabase();
  const { data: businesses, error } = await db.from("businesses").select("id,name,slug").eq("billing_user_id", billingUserId).order("name");
  if (error) throw new Error("Nuk u ngarkua ndarja sipas biznesit.");
  const ids = (businesses ?? []).map((b) => b.id);
  const { data: usage } = ids.length
    ? await db.from("business_usage").select("business_id,used").in("business_id", ids).eq("period_start", periodStart)
    : { data: [] };
  const used = new Map((usage ?? []).map((row) => [row.business_id as string, Number(row.used) || 0]));
  return (businesses ?? []).map((b) => ({ id: b.id as string, name: b.name as string, slug: b.slug as string, used: used.get(b.id) ?? 0 }));
}

/** An assistant reply to the owner counts as one message of the payer's plan.
 * Returns false when the plan has no messages left. */
/** The email of the person who pays the plan, shown to the other members; null when it cannot be read. */
export async function loadPayerEmail(billingUserId: string): Promise<string | null> {
  return createServiceSupabase().from("profiles").select("email").eq("id", billingUserId).maybeSingle()
    .then(r => (r.data?.email ?? null) as string | null, () => null);
}

export async function consumeAssistantMessage(businessId: string): Promise<boolean> {
  const { data, error } = await createServiceSupabase().rpc("consume_assistant_message", { p_business: businessId });
  if (error) {
    console.error("[billing] assistant message", error.message);
    return true;
  }
  return data === true;
}

/**
 * Counts a stored Assistant reply once, keyed by its conversation and request: a resend that recovers the reply does not
 * count it again, and a reply stored before counting ran is counted by its resend. As with consumeAssistantMessage, a
 * failed count never blocks the reply already given; the reply stays uncounted until a resend.
 */
export async function consumeAssistantReply(businessId: string, conversationId: string, requestId: string): Promise<boolean> {
  const { data, error } = await createServiceSupabase().rpc("consume_assistant_reply",
    { p_business: businessId, p_conversation: conversationId, p_request: requestId });
  // Before 20261231120000_assistant_reply_billing is applied, count as before (a resend counts again).
  if (error && ["PGRST202", "42883"].includes(error.code)) return consumeAssistantMessage(businessId);
  if (error) {
    console.error("[billing] assistant reply", error.message);
    return true;
  }
  return data === "charged" || data === "settled";
}

export function billingState(usage: BillingUsage) {
  const counted = usage.used + usage.reserved;
  const monthlyRemaining = Math.max(0, usage.limit - counted);
  const percentage = usage.limit ? Math.min(100, Math.round((counted / usage.limit) * 100)) : 0;
  const exhausted = usage.available === 0;
  const level = exhausted ? "exhausted" : percentage >= 95 ? "urgent" : percentage >= 80 ? "warning" : "normal";
  return { counted, monthlyRemaining, percentage, exhausted, level };
}

/** What the counted replies of a period went to: replies to customers, campaign messages, and the Assistant's replies
 * to the owner. Replies to customers and campaigns leave a sent reservation; the Assistant's are counted without one,
 * so they are the rest of the businesses' count. Null when it cannot be read. */
export async function loadUsageKinds(businessIds: readonly string[], periodStart: string): Promise<{ customers: number; campaigns: number; assistant: number } | null> {
  if (!businessIds.length) return { customers: 0, campaigns: 0, assistant: 0 };
  const db = createServiceSupabase();
  const sent = () => db.from("message_allowance_reservations").select("job_id", { count: "exact", head: true })
    .in("business_id", [...businessIds]).eq("period_start", periodStart).eq("status", "sent");
  const [usage, replies, campaigns] = await Promise.all([
    db.from("business_usage").select("used").in("business_id", [...businessIds]).eq("period_start", periodStart),
    sent().is("campaign_recipient_id", null),
    sent().not("campaign_recipient_id", "is", null),
  ]);
  if (usage.error || replies.error || campaigns.error) return null;
  const used = (usage.data ?? []).reduce((sum, row) => sum + (Number(row.used) || 0), 0);
  const customers = replies.count ?? 0, sentCampaigns = campaigns.count ?? 0;
  return { customers, campaigns: sentCampaigns, assistant: Math.max(0, used - customers - sentCampaigns) };
}
