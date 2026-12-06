import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * Whether this user belongs to the business itself, not only can open it: a platform admin opens any business, but
 * the daily attention check, its notices and the owners' choices belong to members. Null when it could not be read.
 */
export async function readMembership(businessId: string, userId: string): Promise<boolean | null> {
  const { data, error } = await createServiceSupabase().from("business_users").select("user_id")
    .eq("business_id", businessId).eq("user_id", userId).maybeSingle();
  return error ? null : Boolean(data);
}

/**
 * Whether this user follows the daily attention check in this business, whether they can (members only), and how
 * many of the business's members follow it: what a platform admin who is not a member can see instead of a switch.
 */
export async function loadAttentionPreference(businessId: string, userId: string) {
  const db = createServiceSupabase();
  const [members, followers] = await Promise.all([
    db.from("business_users").select("user_id").eq("business_id", businessId),
    db.from("business_attention_preferences").select("user_id").eq("business_id", businessId).eq("enabled", true),
  ]);
  if (members.error || followers.error) throw Error("Preferenca e ndjekjes nuk u ngarkua.");
  const memberIds = new Set((members.data ?? []).map(row => row.user_id as string));
  const following = new Set((followers.data ?? []).map(row => row.user_id as string).filter(id => memberIds.has(id)));
  return { enabled: following.has(userId), member: memberIds.has(userId), members: memberIds.size, following: following.size };
}
