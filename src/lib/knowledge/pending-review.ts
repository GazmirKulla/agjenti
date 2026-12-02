import type { SupabaseClient } from "@supabase/supabase-js";

/** How many knowledge entries the sources proposed and the owner has not confirmed yet (Kreu and "Gati për klientët"). */
export async function pendingReviewCount(db: SupabaseClient, businessId: string): Promise<number> {
  const { data, error } = await db.from("business_discovery_jobs").select("checkpoint").eq("business_id", businessId)
    .eq("status", "completed").not("input->>review", "is", null);
  if (error) throw new Error("pending_review_unavailable");
  return (data ?? []).filter((job) => job.checkpoint?.review?.status === "pending")
    .reduce((sum, job) => sum + (Array.isArray(job.checkpoint.review.knowledgeIds) ? job.checkpoint.review.knowledgeIds.length : 0), 0);
}
