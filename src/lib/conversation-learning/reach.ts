import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * The channels the system can read conversations from, the first stored conversation and how many are stored.
 * The caller has checked access to the business.
 */
export async function readConversationReach(businessId: string) {
  const db = createServiceSupabase();
  const [instagram, whatsapp, stored] = await Promise.all([
    db.from("instagram_connections").select("username").eq("business_id", businessId).eq("status", "connected").maybeSingle(),
    db.from("whatsapp_connections").select("status").eq("business_id", businessId).maybeSingle(),
    db.from("conversations").select("channel,last_message_at,created_at").eq("business_id", businessId).order("created_at", { ascending: true }).limit(1),
  ]);
  const { count } = await db.from("conversations").select("id", { count: "exact", head: true }).eq("business_id", businessId);
  return { instagram, whatsapp, stored, count };
}

/** The business's links and documents, newest first. "*": agent_use exists only after its migration. */
export async function readLinkSources(businessId: string) {
  return createServiceSupabase().from("catalogs").select("*").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(50);
}
