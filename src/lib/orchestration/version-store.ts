import { createServiceSupabase } from "@/lib/supabase/service";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import type { ProcessVersion } from "./linear-definition";
import { compileVisualProcesses } from "./visual-definition";
import { activeFulfillment, MAX_LIMITED_PRODUCTS, readOfferedFulfillment, type FulfillmentConfig } from "@/lib/fulfillment/config";
/** The customer details this business made optional (empty: the defaults). */
export async function readOptionalCustomerFields(businessId: string): Promise<string[]> {
  const { data, error } = await createServiceSupabase().from("businesses").select("optional_customer_fields").eq("id", businessId).maybeSingle();
  if (error) throw new Error("process_configuration_unavailable");
  return Array.isArray(data?.optional_customer_fields) ? data.optional_customer_fields.filter((f: unknown): f is string => typeof f === "string") : [];
}
/** The delivery and payment the customer can choose (null: none configured, orders ask the four customer fields as before). */
export async function readCheckoutFulfillment(businessId: string): Promise<FulfillmentConfig | null> {
  let config: FulfillmentConfig | null;
  try { config = activeFulfillment((await readOfferedFulfillment(businessId)).config); } catch { throw new Error("process_configuration_unavailable"); }
  if (!config) return null;
  // The products limited to some methods: the checkout offers a basket only what all of its items allow.
  const { data, error } = await createServiceSupabase().from("products").select("id,fulfillment_method_ids").eq("business_id", businessId)
    .not("fulfillment_method_ids", "is", null).limit(MAX_LIMITED_PRODUCTS);
  if (error) throw new Error("process_configuration_unavailable");
  const productMethods = Object.fromEntries((data ?? []).map(p => [p.id as string, (p.fulfillment_method_ids as string[]).filter(id => config!.methods.some(m => m.id === id))]));
  return Object.keys(productMethods).length ? { ...config, productMethods } : config;
}
/** Marks loaded versions with the business's optional customer details and its delivery and payment before they are compiled. */
export function withCustomerPolicy<T extends ProcessVersion | null | undefined>(version: T, optional: string[], fulfillment: FulfillmentConfig | null = null): T {
  if (version && optional.length) version.customerOptional = optional;
  if (version) version.fulfillment = fulfillment;
  return version;
}
export function compileProcessVersion(version: ProcessVersion) { return compileVisualProcesses(version); }
/** A pinned process version of this business (a visual one; linear order workflows no longer exist). */
export async function loadProcessVersion(businessId: string, id: string): Promise<ProcessVersion | null> {
  return loadVisualVersion(businessId, id);
}
