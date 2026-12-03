import { createServiceSupabase } from "@/lib/supabase/service";
import { loadBusinessLogos } from "@/lib/businesses/logo";

/**
 * The overview's recent conversations: one business's when it is named (its access checked by the caller), otherwise
 * the platform's, with the newest businesses and their logos (platform admins only, checked by the caller).
 */
export async function readOverviewRows(businessId?: string) {
  const db = createServiceSupabase();
  let recentQuery = db
    .from("conversations")
    .select(
      "id,business_id,last_message_preview,status,customers(display_name,username),businesses(name,slug)",
    )
    .order("last_message_at", { ascending: false })
    .limit(5);
  if (businessId) recentQuery = recentQuery.eq("business_id", businessId);
  const [recentResult, businessesResult] = await Promise.all([
    recentQuery,
    businessId
      ? Promise.resolve({ data: null, error: null })
      : db
          .from("businesses")
          .select("id,name,slug,auto_reply")
          .order("created_at", { ascending: false })
          .limit(5),
  ]);
  return { recentResult, businessesResult };
}

export async function readOverviewLogos(businessIds: string[]) {
  return loadBusinessLogos(createServiceSupabase(), businessIds);
}
