import { encryptSecret } from "@/lib/crypto/tokens";
import { createServiceSupabase } from "@/lib/supabase/service";

/** The business website's catalog address, for the row on Produktet. The caller has checked access to the business. */
export async function readWebsiteCatalogUrl(businessId: string) {
  return createServiceSupabase()
    .from("integrations").select("catalog_url").eq("business_id", businessId).eq("kind", "http").maybeSingle();
}

/** The business's website connection as its settings show it. The caller has checked access to the business. */
export async function readWebsiteIntegration(businessId: string) {
  return createServiceSupabase()
    .from("integrations")
    .select("catalog_url,orders_url,secret_ciphertext")
    .eq("business_id", businessId)
    .eq("kind", "http")
    .maybeSingle();
}

/**
 * Saves the website's catalog and order addresses. A new API key is stored encrypted; without one the stored key is
 * kept, and without either the connection is refused. The caller has checked access and validated the addresses.
 */
export async function saveWebsiteIntegration(businessId: string, input: { catalogUrl: string | null; ordersUrl: string | null; apiSecret: string }) {
  const db = createServiceSupabase();
  const { data: existing, error: existingError } = await db
    .from("integrations")
    .select("secret_ciphertext")
    .eq("business_id", businessId)
    .eq("kind", "http")
    .maybeSingle();

  if (existingError) return { error: "Nuk u lexua lidhja ekzistuese." };

  const secretCiphertext = input.apiSecret
    ? encryptSecret(input.apiSecret)
    : (existing?.secret_ciphertext ?? null);
  if (!secretCiphertext)
    return { error: "Vendos API key për katalogun e jashtëm." };

  await db
    .from("integrations")
    .upsert(
      {
        business_id: businessId,
        kind: "http",
        catalog_url: input.catalogUrl,
        orders_url: input.ordersUrl,
        secret_ciphertext: secretCiphertext,
      },
      { onConflict: "business_id,kind" },
    )
    .throwOnError();

  await db
    .from("businesses")
    .update({ catalog_source: "external" })
    .eq("id", businessId)
    .throwOnError();
  return null;
}

/** Removes the website connection; the business's own catalog is used again. */
export async function disconnectWebsiteIntegration(businessId: string) {
  const db = createServiceSupabase();
  await db
    .from("integrations")
    .delete()
    .eq("business_id", businessId)
    .eq("kind", "http")
    .throwOnError();
  await db
    .from("businesses")
    .update({ catalog_source: "internal" })
    .eq("id", businessId)
    .throwOnError();
}
