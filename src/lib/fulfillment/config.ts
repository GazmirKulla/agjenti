import { createServiceSupabase } from "@/lib/supabase/service";
import { isDeliveryArea, isPlaceId } from "@/lib/places";
import { areaLabel, DELIVERY_FIELDS, forWebsiteOrders, fulfillmentConfigError, originError, type DeliveryFieldKey, type FulfillmentConfig, type WebsiteRate } from "./model";

export * from "./model";
/** Other-currency fees as stored (save_fulfillment_config keeps them well formed); absent when there are none. */
const fees = (value: unknown) => Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length);
const num = (value: unknown) => value === null || value === undefined || value === "" ? null : Number(value);

/**
 * The stored revision of the business's delivery and payment (fulfillment_revisions, 20261230120000): every save, from
 * the settings page, the Assistant or the website sync, advances it under the lock of the write. "0" before the first save.
 * The Assistant reads it with the configuration and names it in its proposal (fulfillment.manage base_revision); the
 * save checks it inside the same transaction as the write. Not a credential: tenant and authorization checks stay the
 * server's. Throws while the migration is not applied, so the Assistant's change fails closed (the settings page saves).
 */
export async function readFulfillmentRevision(businessId: string): Promise<string> {
  const { data, error } = await createServiceSupabase().from("fulfillment_revisions").select("revision").eq("business_id", businessId).maybeSingle();
  if (error) throw new Error("fulfillment_revision_unavailable");
  return String((data as { revision?: number | string } | null)?.revision ?? 0);
}

/** The whole configuration, active and inactive, in the owner's order. */
export async function readFulfillmentConfig(businessId: string): Promise<FulfillmentConfig> {
  const db = createServiceSupabase();
  const [methods, zones, payments, links, origin] = await Promise.all([
    db.from("fulfillment_methods").select("id,kind,label,is_active,fee_mode,flat_fee,free_above,fee_currency,other_fees,eta,notes,customer_fields,position,external_id,website_rates").eq("business_id", businessId).order("position"),
    db.from("fulfillment_zones").select("id,method_id,label,fee,eta,is_fallback,position,other_fees,area").eq("business_id", businessId).order("position"),
    db.from("payment_methods").select("id,kind,label,instructions,is_active,position,external_id").eq("business_id", businessId).order("position"),
    db.from("fulfillment_method_payments").select("method_id,payment_method_id").eq("business_id", businessId),
    readOriginPlace(businessId),
  ]);
  if (methods.error || zones.error || payments.error || links.error) throw new Error("fulfillment_configuration_unavailable");
  return {
    ...(origin ? { origin } : {}),
    methods: (methods.data ?? []).map(m => ({
      id: m.id, kind: m.kind, label: m.label, isActive: m.is_active, feeMode: m.fee_mode, flatFee: num(m.flat_fee), freeAbove: num(m.free_above),
      feeCurrency: m.fee_currency ?? "ALL", ...(fees(m.other_fees) ? { otherFees: m.other_fees } : {}),
      eta: m.eta, notes: m.notes,
      customerFields: (Array.isArray(m.customer_fields) ? m.customer_fields : []).filter((f: { key?: unknown }) => DELIVERY_FIELDS.includes(f?.key as DeliveryFieldKey))
        .map((f: { key: DeliveryFieldKey; required?: unknown }) => ({ key: f.key, required: f.required === true })),
      zones: (zones.data ?? []).filter(z => z.method_id === m.id).map(z => ({ id: z.id, label: z.label, fee: Number(z.fee), eta: z.eta, isFallback: z.is_fallback,
        ...(fees(z.other_fees) ? { otherFees: z.other_fees } : {}), ...(isDeliveryArea(z.area) ? { area: z.area } : {}) })),
      paymentIds: (links.data ?? []).filter(l => l.method_id === m.id).map(l => l.payment_method_id),
      ...(m.external_id ? { externalId: m.external_id } : {}),
      ...(Array.isArray(m.website_rates) && m.website_rates.length ? { websiteRates: m.website_rates as WebsiteRate[] } : {}),
    })),
    payments: (payments.data ?? []).map(p => ({ id: p.id, kind: p.kind, label: p.label, instructions: p.instructions, isActive: p.is_active,
      ...(p.external_id ? { externalId: p.external_id } : {}) })),
  };
}

/**
 * The website the business's orders go to (the host of its orders URL), or null when the Agent keeps them. While they
 * go there the website handles delivery, payment and the parcel: the Agent offers only the website's own methods,
 * and its own delivery and courier settings open again once the orders URL is removed. Throws when it cannot be read.
 */
export async function readOrdersWebsite(businessId: string): Promise<string | null> {
  const { data, error } = await createServiceSupabase().from("integrations").select("orders_url").eq("business_id", businessId).eq("kind", "http").maybeSingle();
  if (error) throw new Error("orders_website_unavailable");
  const url = data?.orders_url?.trim();
  if (!url) return null;
  try { return new URL(url).hostname; } catch { return url.slice(0, 80); }
}

/** The configuration the business offers: only the website's methods while its orders go to the website. */
export async function readOfferedFulfillment(businessId: string): Promise<{ config: FulfillmentConfig; website: string | null }> {
  const [config, website] = await Promise.all([readFulfillmentConfig(businessId), readOrdersWebsite(businessId)]);
  return { config: website ? forWebsiteOrders(config) : config, website };
}

/** The currencies other than lek the business's products are priced in: delivery takes its own fees for each. */
export async function readOtherProductCurrencies(businessId: string): Promise<string[]> {
  const { data, error } = await createServiceSupabase().from("products").select("currency").eq("business_id", businessId).neq("currency", "ALL").is("archived_at", null).limit(1000);
  if (error) throw new Error("product_currencies_unavailable");
  return [...new Set((data ?? []).map(row => String(row.currency)))].sort();
}

/** The place the business's parcels leave from: its profile's city (public_profile.location.placeId). Throws when unread. */
export async function readOriginPlace(businessId: string): Promise<string | null> {
  const { data, error } = await createServiceSupabase().from("businesses").select("public_profile").eq("id", businessId).maybeSingle();
  if (error) throw new Error("fulfillment_configuration_unavailable");
  const id = (data?.public_profile as { location?: { placeId?: unknown } } | null)?.location?.placeId;
  return isPlaceId(id) ? id : null;
}

/** expectedRevision: the revision the change was prepared from; the database refuses it when another save came since. */
export async function saveFulfillmentConfig(businessId: string, config: FulfillmentConfig, expectedRevision?: string) {
  const error = fulfillmentConfigError(config) ?? originError(config, await readOriginPlace(businessId));
  if (error) throw new Error(error);
  // The city is the profile's, never saved here; a "location" zone is named by its area.
  const { methods, payments } = config;
  const stored = { payments, methods: methods.map(m => m.feeMode === "location" ? { ...m, zones: m.zones.map(z => ({ ...z, label: areaLabel(z.area!) })) } : m) };
  // The settings page sends no revision: the call stays the two-argument form it always was.
  const { error: saved } = await createServiceSupabase().rpc("save_fulfillment_config", { p_business: businessId, p_config: stored,
    ...(expectedRevision === undefined ? {} : { p_expected_revision: Number(expectedRevision) }) });
  if (saved) throw new Error(saved.message.match(/^[a-z_]+$/) ? saved.message : "fulfillment_save_failed");
}
