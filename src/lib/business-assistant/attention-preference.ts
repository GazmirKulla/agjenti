import { createServiceSupabase } from "@/lib/supabase/service";

/** Whether this user follows the daily attention check in this business. */
export async function loadAttentionPreference(businessId: string, userId: string) {
  const { data, error } = await createServiceSupabase().from("business_attention_preferences").select("enabled,checked_at")
    .eq("business_id", businessId).eq("user_id", userId).maybeSingle();
  if (error) throw Error("Preferenca e ndjekjes nuk u ngarkua.");
  return { enabled: (data?.enabled ?? false) as boolean };
}
