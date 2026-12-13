import { fetchLinkedCatalogDocument } from "@/lib/integrations/zana";
import { LinkedCatalogError, normalizeLinkedProduct } from "@/lib/integrations/linked-catalog";
import { createServiceSupabase } from "@/lib/supabase/service";
import { readWebsiteFulfillment } from "@/lib/fulfillment/website";
import { recordSystem } from "@/lib/tracking/system-events";
import { keepProductPhoto, storedPhoto } from "./photo-copy";

const errors: Record<string, string> = {
  unauthorized: "Nuk ke qasje në këtë biznes.",
  product_unavailable: "Produkti i lidhur nuk u gjet.",
  invalid_price: "Çmimi që jep webi nuk është i vlefshëm.",
  invalid_variant: "Një variant i webit nuk ka formatin e pranuar.",
  invalid_spec: "Përshkrimi i produktit nga webi është shumë i madh ose i pavlefshëm.",
};

/** What became of the delivery and payment the website declares: kept in line, removed, or left as they were. */
export type WebsiteFulfillmentSync = "synced" | "removed" | "invalid" | "failed";
export type LinkedSyncResult = { synced: number; missing: string[]; failed: { name: string; error: string }[]; fulfillment?: WebsiteFulfillmentSync; discounts?: WebsiteDiscountsSync };
/** Whether the website's orders take a discount (contract 2.2), as the catalog declares it now. */
export type WebsiteDiscountsSync = "declared" | "not_declared" | "failed";

/**
 * Contract 2.1: the catalog's "fulfillment" becomes the business's delivery and payment, as the website's (read only).
 * A catalog without it removes the website's methods; a broken declaration changes nothing and is reported.
 * The products' sync never fails because of it.
 */
async function syncWebsiteFulfillment(businessId: string, raw: unknown): Promise<WebsiteFulfillmentSync> {
  let outcome: WebsiteFulfillmentSync;
  let config: ReturnType<typeof readWebsiteFulfillment> | undefined;
  try { config = readWebsiteFulfillment(raw); } catch { config = undefined; }
  if (config === undefined) outcome = "invalid";
  else {
    const { error } = await createServiceSupabase().rpc("save_website_fulfillment", { p_business: businessId, p_config: config });
    outcome = error ? (error.message === "invalid_website_fulfillment" ? "invalid" : "failed") : config ? "synced" : "removed";
  }
  await recordSystem("system.website_fulfillment", outcome, { businessId, reason: outcome === "invalid" ? "invalid_website_fulfillment" : undefined });
  return outcome;
}

/** Contract 2.2: the catalog's "orders": {"discounts": true} lets an order's discount go to the website; anything else stops it. */
export function declaresDiscounts(orders: unknown): boolean {
  return Boolean(orders) && typeof orders === "object" && !Array.isArray(orders) && (orders as { discounts?: unknown }).discounts === true;
}

async function syncWebsiteDiscounts(businessId: string, orders: unknown): Promise<WebsiteDiscountsSync> {
  const declared = declaresDiscounts(orders);
  const { error } = await createServiceSupabase().from("integrations").update({ website_discounts: declared })
    .eq("business_id", businessId).eq("kind", "http");
  const outcome: WebsiteDiscountsSync = error ? "failed" : declared ? "declared" : "not_declared";
  await recordSystem("system.website_discounts", outcome, { businessId, reason: error ? "integration_write_failed" : undefined });
  return outcome;
}

/**
 * Brings linked products in line with the live website catalog: prices, variants with the
 * website's ids, and what the order needs. The website stays the only source of these values.
 */
export async function syncLinkedProducts(input: { businessId: string; userId: string; productIds?: string[] }): Promise<LinkedSyncResult> {
  const db = createServiceSupabase();
  let read = db.from("products").select("id,name,external_id,image_url,description,external_spec").eq("business_id", input.businessId)
    .eq("source", "linked").not("external_id", "is", null);
  if (input.productIds?.length) read = read.in("id", input.productIds);
  const { data: linked, error } = await read;
  if (error) throw new Error("Produktet e lidhura nuk u lexuan.");
  const result: LinkedSyncResult = { synced: 0, missing: [], failed: [] };
  if (!linked?.length) return result;
  const catalog = await fetchLinkedCatalogDocument(input.businessId);
  result.fulfillment = await syncWebsiteFulfillment(input.businessId, catalog.fulfillment);
  result.discounts = await syncWebsiteDiscounts(input.businessId, catalog.orders);
  const remote = new Map(catalog.products.map((p) => [p.id, p]));
  for (const product of linked) {
    const source = remote.get(product.external_id!);
    if (!source) {
      result.missing.push(product.name);
      continue;
    }
    try {
      const next = normalizeLinkedProduct(source, catalog.currency);
      const { error: syncError } = await db.rpc("sync_linked_product", {
        p_business: input.businessId, p_user: input.userId, p_product: product.id,
        p_price_mode: next.priceMode, p_price: next.price, p_price_max: next.priceMax, p_price_unit: next.priceUnit,
        p_currency: next.currency, p_variants: next.variants, p_spec: next.description ? { ...next.spec, description: next.description } : next.spec, p_other_prices: next.otherPrices,
      });
      if (syncError) throw new Error(errors[syncError.message] ?? "Produkti nuk u përditësua nga webi.");
      // A product without a photo takes the website's, kept in the platform's storage; one the owner chose (stored there)
      // is kept. A bare link outside it came from the website and may have stopped working (a website that moved its
      // storage), so it is replaced with the website's current photo. A failed write leaves it as it was.
      if (next.imageUrl && (!product.image_url?.trim() || (!storedPhoto(product.image_url) && product.image_url !== next.imageUrl)))
        await db.from("products").update({ image_url: await keepProductPhoto(input.businessId, next.imageUrl) }).eq("id", product.id).eq("business_id", input.businessId).then(() => undefined, () => undefined);
      // The website's description fills an empty one and replaces the one it sent before; a text the owner wrote here is kept.
      const current = product.description?.trim(), before = (product.external_spec as { description?: string } | null)?.description;
      if (next.description && current !== next.description && (!current || current === before)) {
        const { error: textError } = await db.from("products").update({ description: next.description }).eq("id", product.id).eq("business_id", input.businessId);
        if (textError) throw new Error("Përshkrimi nga webi nuk u ruajt.");
      }
      result.synced += 1;
    } catch (err) {
      result.failed.push({ name: product.name, error: err instanceof LinkedCatalogError || err instanceof Error ? err.message : "Produkti nuk u përditësua." });
    }
  }
  return result;
}

export function describeSync(result: LinkedSyncResult): { success?: string; error?: string } {
  const parts = [`${result.synced} produkte u përditësuan nga webi.`];
  if (result.missing.length) parts.push(`Nuk janë më në katalogun e webit: ${result.missing.join(", ")}.`);
  if (result.failed.length) parts.push(result.failed.map((f) => `${f.name}: ${f.error}`).join(" "));
  if (result.fulfillment === "synced") parts.push("Dorëzimi dhe pagesat u përditësuan nga webi.");
  if (result.fulfillment === "removed") parts.push("Webi nuk deklaron më dorëzim; mënyrat e tij u hoqën.");
  if (result.fulfillment === "invalid") parts.push("Dorëzimi që deklaron webi nuk ka formatin e kontratës; mbeti ai i mëparshmi.");
  if (result.fulfillment === "failed") parts.push("Dorëzimi nga webi nuk u ruajt; provo përsëri.");
  const problem = result.failed.length || result.missing.length || result.fulfillment === "invalid" || result.fulfillment === "failed";
  return problem ? { error: parts.join(" ") } : { success: parts.join(" ") };
}
