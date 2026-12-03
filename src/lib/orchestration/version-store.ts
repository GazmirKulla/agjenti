import { createServiceSupabase } from "@/lib/supabase/service";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import type { ProcessVersion } from "./linear-definition";
import { compileVisualProcesses } from "./visual-definition";
import { activeFulfillment, readFulfillmentConfig, type FulfillmentConfig } from "@/lib/fulfillment/config";
/** The customer details this business made optional (empty: the defaults). */
export async function readOptionalCustomerFields(businessId: string): Promise<string[]> {
  const { data, error } = await createServiceSupabase().from("businesses").select("optional_customer_fields").eq("id", businessId).maybeSingle();
  if (error) throw new Error("process_configuration_unavailable");
  return Array.isArray(data?.optional_customer_fields) ? data.optional_customer_fields.filter((f: unknown): f is string => typeof f === "string") : [];
}
/** The delivery and payment the customer can choose (null: none configured, orders ask the four customer fields as before). */
export async function readCheckoutFulfillment(businessId: string): Promise<FulfillmentConfig | null> {
  try { return activeFulfillment(await readFulfillmentConfig(businessId)); } catch { throw new Error("process_configuration_unavailable"); }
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
