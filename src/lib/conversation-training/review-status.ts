import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * What waits for the owner's review: lessons from conversations, training sessions in progress, and links being read
 * (only when the business may read catalogs). The caller has checked access to the business.
 */
export async function readReviewStatus(businessId: string, canReadCatalogs: () => Promise<boolean>) {
  const db = createServiceSupabase();
  const [suggestions, sessions, readsCatalogs] = await Promise.all([
    db.from("conversation_training_suggestions").select("id", { count: "exact", head: true }).eq("business_id", businessId)
      .in("status", ["pending", "approved"]).neq("operation", "duplicate"),
    db.from("conversation_training_sessions").select("status").eq("business_id", businessId)
      .in("status", ["uploading", "queued", "running", "failed"]).limit(20),
    canReadCatalogs(),
  ]);
  const catalogs = readsCatalogs ? await db.from("catalogs").select("index_status").eq("business_id", businessId)
    .eq("active", false).in("index_status", ["indexing", "review", "failed"]) : null;
  return { suggestions, sessions, catalogs };
}
