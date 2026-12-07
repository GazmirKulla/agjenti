import { createServiceSupabase } from "@/lib/supabase/service";
import type { CommandActor } from "@/lib/actions/command-actor";
import { withNoticeSubjects } from "@/lib/conversations/notice-subject";

/** The owner's own multi-step plans and follow-up notices, newest first. The actor carries the checked access. */
export async function readOperationActivity(actor: CommandActor) {
  const db = createServiceSupabase();
  const [plans, events] = await Promise.all([
    db.from("business_operation_plans").select("id,title,state,steps,created_at,updated_at").eq("business_id", actor.business.id).eq("user_id", actor.userId).order("updated_at", { ascending: false }).limit(20),
    db.from("business_attention_events").select("id,title,detail,href,created_at").eq("business_id", actor.business.id).eq("user_id", actor.userId).order("created_at", { ascending: false }).limit(20),
  ]);
  const notices = events.error ? null : await withNoticeSubjects(db, actor.business.id, actor.business.slug, events.data ?? []);
  return { plans, events: { error: events.error, data: notices } };
}

/** The state of each step's request, for the plans' progress. */
export async function readOperationReceipts(actor: CommandActor, ids: string[]) {
  return ids.length ? await createServiceSupabase().from("business_operation_receipts").select("id,state").eq("business_id", actor.business.id).eq("user_id", actor.userId).in("id", ids) : { data: [], error: null };
}

/** The latest follow-up notices for this person in this business, for the bell in the top bar. */
export async function readAttentionNotifications(businessId: string, slug: string, userId: string, limit = 6) {
  const db = createServiceSupabase();
  const { data, error } = await db.from("business_attention_events").select("id,title,detail,href,created_at")
    .eq("business_id", businessId).eq("user_id", userId).order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error("Njoftimet nuk u lexuan.");
  return withNoticeSubjects(db, businessId, slug, data ?? []);
}
