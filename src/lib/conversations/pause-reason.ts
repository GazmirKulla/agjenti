import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Why the agent does not answer in a paused conversation, read from what the server already stored: the customer's
 * messages in the queue, the staff's messages and the recorded hand-offs. Only codes; never from message text.
 * unrecorded: nothing stored explains it (a pause from the panel leaves no cause).
 */
export type PauseReason = "reply_failed" | "send_failed" | "staff_replied" | "handoff" | "handoff_complaint" | "handoff_dissatisfied" | "handoff_not_helped" | "unrecorded";

type Job = { id: number; status: string; handoff_requested: boolean | null; reply: string | null; created_at: string };
type Evidence = { job?: Job | null; lastSent?: Job | null; staffAt?: string | null; handoff?: { reason: string | null; created_at: string } | null };
const escalationCodes: Record<string, PauseReason> = { complaint: "handoff_complaint", dissatisfied: "handoff_dissatisfied", not_helped: "handoff_not_helped" };

/** The latest stored cause after the agent's last sent reply: a reply sent later means the earlier cause was over. */
export function pauseReason({ job, lastSent, staffAt, handoff }: Evidence): PauseReason {
  const stopped = job && (!lastSent || job.id > lastSent.id) ? job : lastSent?.handoff_requested ? lastSent : null;
  const staff = staffAt && (!lastSent || Date.parse(staffAt) > Date.parse(lastSent.created_at)) ? staffAt : null;
  if (staff && (!stopped || Date.parse(staff) > Date.parse(stopped.created_at))) return "staff_replied";
  if (!stopped) return "unrecorded";
  if (stopped.status === "uncertain") return "send_failed";
  // A message that failed with a reply already prepared failed while sending it.
  if (stopped.status === "failed") return stopped.reply ? "send_failed" : "reply_failed";
  const known = handoff && Date.parse(handoff.created_at) >= Date.parse(stopped.created_at) ? handoff.reason : null;
  return (known && Object.hasOwn(escalationCodes, known) ? escalationCodes[known] : undefined) ?? "handoff";
}

/** Null when it cannot be read: the conversation still shows, without a guessed cause. */
export async function loadPauseReason(db: SupabaseClient, businessId: string, conversationId: string): Promise<PauseReason | null> {
  const jobs = () => db.from("workflow_inbound_queue").select("id,status,handoff_requested,reply,created_at")
    .eq("business_id", businessId).eq("conversation_id", conversationId).eq("operation_kind", "inbound");
  const [stopped, sent, staff, handoff] = await Promise.all([
    jobs().in("status", ["failed", "uncertain"]).order("id", { ascending: false }).limit(1).maybeSingle(),
    jobs().eq("status", "sent").order("id", { ascending: false }).limit(1).maybeSingle(),
    db.from("messages").select("created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq("direction", "outbound").eq("source", "staff").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("capability_events").select("reason,created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq("capability", "customer.escalation").eq("point", "handed_off").eq("mode", "live").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (stopped.error || sent.error || staff.error || handoff.error) return null;
  return pauseReason({ job: stopped.data, lastSent: sent.data, staffAt: staff.data?.created_at, handoff: handoff.data });
}

/** What the owner reads under the conversation (UI text, translated by the panel). */
export const pauseReasonText: Record<PauseReason, string> = {
  reply_failed: "Agjenti u ndal sepse nuk arriti ta përgatisë përgjigjen.",
  send_failed: "Agjenti u ndal sepse dërgimi i përgjigjes nuk u konfirmua. Kontrollo nëse klienti e ka marrë.",
  staff_replied: "Agjenti u ndal sepse stafi i shkroi klientit në këtë bisedë.",
  handoff: "Agjenti ia kaloi bisedën stafit dhe nuk përgjigjet më.",
  handoff_complaint: "Agjenti ia kaloi bisedën stafit sepse klienti ka një ankesë.",
  handoff_dissatisfied: "Agjenti ia kaloi bisedën stafit sepse klienti duket i pakënaqur.",
  handoff_not_helped: "Agjenti ia kaloi bisedën stafit sepse nuk po e ndihmonte klientin.",
  unrecorded: "Agjenti është i ndalur në këtë bisedë; nuk ka shkak të regjistruar.",
};
