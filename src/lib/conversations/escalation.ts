import { createServiceSupabase } from "@/lib/supabase/service";

const reasons: Record<string, string> = {
  dissatisfied: "Klienti duket i pakënaqur", complaint: "Klienti ka një ankesë", not_helped: "Agjenti nuk po e ndihmon klientin",
};

/**
 * A notice to the business's owners in the panel (Kreu, attention events), with a link to the conversation, once per
 * source id and owner; never a message to the customer. Returns whether the business has owners to tell.
 */
async function noticeOwners(businessId: string, conversationId: string | null, sourceId: string, notice: (who: string) => { title: string; detail: string }) {
  const db = createServiceSupabase();
  const [{ data: business }, { data: owners }, { data: conversation }] = await Promise.all([
    db.from("businesses").select("slug").eq("id", businessId).maybeSingle(),
    db.from("business_users").select("user_id").eq("business_id", businessId).eq("role", "owner"),
    conversationId ? db.from("conversations").select("participant_display_name").eq("id", conversationId).eq("business_id", businessId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!business?.slug || !owners?.length) return false;
  const { data: existing } = await db.from("business_attention_events").select("user_id").eq("business_id", businessId).eq("source_id", sourceId);
  const notified = new Set((existing ?? []).map(row => row.user_id));
  const { title, detail } = notice(conversation?.participant_display_name ? ` (${conversation.participant_display_name})` : "");
  const rows = owners.filter(owner => !notified.has(owner.user_id)).map(owner => ({
    business_id: businessId, user_id: owner.user_id, source_id: sourceId, title, detail,
    href: conversationId ? `/b/${business.slug}/inbox/${conversationId}` : `/b/${business.slug}/inbox`,
  }));
  if (rows.length) {
    const { error } = await db.from("business_attention_events").insert(rows);
    if (error) throw new Error("attention_notice_failed");
  }
  return true;
}

/**
 * Tells the business's owners that a customer needs a person. One notice per conversation and day.
 */
export async function notifyStaffOfUnhappyCustomer(businessId: string, conversationId: string, escalation: { reason: string; action: "handoff" | "notify" }) {
  await noticeOwners(businessId, conversationId, `escalation:${conversationId}:${new Date().toISOString().slice(0, 10)}`, who => ({
    title: `${reasons[escalation.reason] ?? "Klientit i duhet një person"}${who}`,
    detail: escalation.action === "handoff" ? "Agjenti ia kaloi bisedën stafit dhe nuk përgjigjet më derisa ta rifillosh." : "Agjenti vazhdon të përgjigjet; shiko bisedën.",
  }));
}

/**
 * Tells the business's owners that a customer's message got no reply after every attempt (MF-65), so the customer
 * is not left waiting with no one aware. One notice per message; the Agent answers the customer's next message.
 */
export async function notifyStaffOfUnansweredCustomer(businessId: string, conversationId: string | null, jobId: number | string) {
  return noticeOwners(businessId, conversationId, `reply_failed:${jobId}`, who => ({
    title: `Agjenti nuk arriti t'i përgjigjet një klienti${who}`,
    detail: "Përgjigjja dështoi pas disa përpjekjeve. Shkruaji vetë klientit; Agjenti i përgjigjet mesazhit të tij të ardhshëm.",
  }));
}
