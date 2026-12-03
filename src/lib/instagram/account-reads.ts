import { createServiceSupabase } from "@/lib/supabase/service";

/** The business's live Instagram connection, as the account page shows it. The caller has checked access. */
export async function readInstagramConnection(businessId: string) {
  return createServiceSupabase()
    .from("instagram_connections")
    .select(
      "id,discovery_generation,username,ig_user_id,status,expires_at,last_error,refreshed_at,access_token_ciphertext",
    )
    .eq("business_id", businessId)
    .neq("status", "disconnected")
    .maybeSingle();
}

/** What discovery captured of this connection's profile, for the account page. */
export async function readInstagramCaptures(businessId: string, connection: { id: string; discovery_generation: unknown }) {
  const db = createServiceSupabase();
  return Promise.all([
    db.from("business_discovery").select("source_profile")
      .eq("business_id", businessId).maybeSingle(),
    db.from("business_discovery_jobs").select("source,input,profile:checkpoint->profile")
      .eq("business_id", businessId).eq("source", "instagram")
      .eq("input->>connectionId", connection.id).eq("input->>generation", connection.discovery_generation)
      .order("created_at", { ascending: false }).limit(24),
  ]);
}
