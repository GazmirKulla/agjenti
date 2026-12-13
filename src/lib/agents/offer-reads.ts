import { effectivePrice } from "@/lib/products/effective-price";
import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * What the agent's pages show of the offer: the active services and products, and how many are not offered.
 * The caller has checked access to the business.
 */
export async function readServicesOffer(businessId: string) {
  const db = createServiceSupabase();
  const [active, inactive] = await Promise.all([
    db.from("booking_services").select("id,name,description,price_amount,currency,price_mode,duration_minutes,booking_enabled").eq("business_id", businessId).eq("is_active", true).order("name").limit(50),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", false),
  ]);
  return { active, inactive };
}

export async function readProductsOffer(businessId: string) {
  const db = createServiceSupabase();
  const [published, drafts] = await Promise.all([
    db.from("products").select("id,name,price_amount,currency,price_mode,price_max,price_unit", { count: "exact" }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null).order("updated_at", { ascending: false }).limit(8),
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", false).is("archived_at", null),
  ]);
  const ids = (published.data ?? []).map(p => p.id);
  const variants = ids.length ? await db.from("product_variants").select("product_id,price_amount").eq("business_id", businessId).eq("is_active", true).in("product_id", ids).limit(1000) : null;
  // Variants that could not be read leave no price to show: the stored one may be only the cheapest.
  if (variants?.error) return { published: { ...published, data: null, error: variants.error }, drafts };
  return { published: { ...published, data: (published.data ?? []).map(p => ({ ...p, ...effectivePrice(p, (variants?.data ?? []).filter(v => v.product_id === p.id)) })) }, drafts };
}

/** Knowledge titles for the agent's test, keyed for the reply's sources. */
export async function readKnowledgeTitles(businessId: string) {
  return createServiceSupabase().from("knowledge_entries").select("id,title,is_active,intent_key").eq("business_id", businessId).limit(1000);
}

/** Whether the agent may book: the calendar setting and one bookable service. */
export async function readBookingSetup(businessId: string) {
  const db = createServiceSupabase();
  const [calendar, services] = await Promise.all([
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("booking_services").select("id").eq("business_id", businessId).eq("is_active", true).eq("booking_enabled", true).limit(1),
  ]);
  return { calendar, services };
}
