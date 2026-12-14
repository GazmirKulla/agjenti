import { createServiceSupabase } from "@/lib/supabase/service";
import { conversationNoticeHref } from "./notice-subject";
import type { UnreadMedia } from "./message-references";

const reasons: Record<string, string> = {
  dissatisfied: "Klienti duket i pakënaqur", complaint: "Klienti ka një ankesë", not_helped: "Agjenti nuk po e ndihmon klientin",
};
// With a customer the bell and Njoftimet show only the title, so a hand-off's title says that the Agent stopped and why.
const handoffTitles: Record<string, string> = {
  dissatisfied: "Agjenti u ndal: klienti duket i pakënaqur", complaint: "Agjenti u ndal: klienti ka një ankesë", not_helped: "Agjenti u ndal: nuk po e ndihmonte klientin",
};

/**
 * A notice to the business's owners in the panel (Kreu, attention events), with a link to the conversation, once per
 * source id and owner; never a message to the customer. Returns whether the business has owners to tell.
 */
async function noticeOwners(businessId: string, conversationId: string | null, sourceId: string, notice: { title: string; detail: string }) {
  const db = createServiceSupabase();
  const [{ data: business }, { data: owners }] = await Promise.all([
    db.from("businesses").select("slug").eq("id", businessId).maybeSingle(),
    db.from("business_users").select("user_id").eq("business_id", businessId).eq("role", "owner"),
  ]);
  if (!business?.slug || !owners?.length) return false;
  const { data: existing } = await db.from("business_attention_events").select("user_id").eq("business_id", businessId).eq("source_id", sourceId);
  const notified = new Set((existing ?? []).map(row => row.user_id));
  const { title, detail } = notice;
  const rows = owners.filter(owner => !notified.has(owner.user_id)).map(owner => ({
    business_id: businessId, user_id: owner.user_id, source_id: sourceId, title, detail,
    href: conversationId ? conversationNoticeHref(business.slug, conversationId) : `/b/${business.slug}/inbox`,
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
  await noticeOwners(businessId, conversationId, `escalation:${conversationId}:${new Date().toISOString().slice(0, 10)}`, {
    title: escalation.action === "handoff" ? handoffTitles[escalation.reason] ?? "Agjenti u ndal: klientit i duhet një person"
      : reasons[escalation.reason] ?? "Klientit i duhet një person",
    detail: escalation.action === "handoff" ? "Agjenti ia kaloi bisedën stafit dhe nuk përgjigjet më derisa ta rifillosh." : "Agjenti vazhdon të përgjigjet; shiko bisedën.",
  });
}

/**
 * Tells the business's owners that a customer's message got no reply after every attempt (MF-65), so the customer
 * is not left waiting with no one aware. One notice per message. The database pauses that conversation with the
 * failure (pause_exhausted_workflow_conversation), so the Agent stays silent until staff resume it.
 */
export async function notifyStaffOfUnansweredCustomer(businessId: string, conversationId: string | null, jobId: number | string) {
  return noticeOwners(businessId, conversationId, `reply_failed:${jobId}`, {
    title: "Agjenti u ndal: nuk arriti t'i përgjigjet klientit",
    detail: "Përgjigjja dështoi pas disa përpjekjeve. Shkruaji vetë klientit; Agjenti nuk përgjigjet më në këtë bisedë derisa ta rifillosh.",
  });
}

/** Tells the owners that a reply's delivery was not confirmed: the conversation is paused with that receipt. Once per message. */
export async function notifyStaffOfUnconfirmedReply(businessId: string, conversationId: string | null, jobId: number | string) {
  return noticeOwners(businessId, conversationId, `send_failed:${jobId}`, {
    title: "Agjenti u ndal: dërgimi i përgjigjes nuk u konfirmua",
    detail: "Kontrollo nëse klienti e mori përgjigjen. Agjenti nuk përgjigjet më në këtë bisedë derisa ta rifillosh.",
  });
}

/**
 * Tells the business's owners that the customer edited or deleted a message an action already started from (an
 * order, a booking): the agent changes nothing; staff decide through the existing amendment paths. Once per change.
 */
export async function notifyStaffOfChangedFact(businessId: string, conversationId: string, changeKey: string, kind: "edit" | "delete") {
  return noticeOwners(businessId, conversationId, `message_change:${changeKey}`, {
    title: kind === "delete" ? "Klienti fshiu një mesazh që përdori një veprim" : "Klienti ndryshoi një mesazh që përdori një veprim",
    detail: "Agjenti nuk e ndryshoi veprimin e nisur. Shiko bisedën dhe ndrysho porosinë ose rezervimin nëse duhet.",
  });
}

const mediaLabels: Record<UnreadMedia, string> = { photo: "një foto", post: "një postim", audio: "një mesazh zanor", video: "një video", file: "një skedar" };
/** Tells the owners that the customer sent something the system could not read; the agent keeps answering. Once per message. */
export async function notifyStaffOfUnreadMedia(businessId: string, conversationId: string, jobId: number | string, media: UnreadMedia[]) {
  return noticeOwners(businessId, conversationId, `unread_media:${jobId}`, {
    title: `Klienti dërgoi ${media.map(kind => mediaLabels[kind]).join(" dhe ")} që duhet ta shohësh ti`,
    detail: "Agjenti nuk mundi ta lexojë dhe i tha klientit se një koleg po e shikon. Hape bisedën dhe përgjigju; Agjenti vazhdon për pyetjet e tjera.",
  });
}
