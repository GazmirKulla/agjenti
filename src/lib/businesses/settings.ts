import { createServiceSupabase } from "@/lib/supabase/service";
import { loadBusinessLogo } from "./logo";

/** Cilësimet → Biznesi: whether the catalog comes from an external API, the logo and the connected Instagram account. */
export async function loadBusinessSettings(businessId: string) {
  const db = createServiceSupabase();
  const { data: integration, error } = await db.from("integrations").select("catalog_url")
    .eq("business_id", businessId).eq("kind", "http").maybeSingle();
  if (error) throw new Error("Nuk u ngarkua integrimi i biznesit.");
  const [logo, { data: instagram }] = await Promise.all([
    loadBusinessLogo(db, businessId),
    db.from("instagram_connections").select("id").eq("business_id", businessId).eq("status", "connected").maybeSingle(),
  ]);
  return { catalogLinked: Boolean(integration?.catalog_url?.trim()), logo, instagramConnected: Boolean(instagram) };
}
