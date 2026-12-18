import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The Inbox filters, shared by the web and the native app. Each is decided by the server from the business's own rows:
 *   owner     a customer waits for the owner's answer to a question the Agent did not know
 *   awaiting  the customer's latest message has no delivered reply after it
 *   orders    the conversation or its linked customer has an order (drafts and failures excluded)
 *   contact   a phone number or an email was given
 *   lead      a phone number was given and there is no order yet (Home's «Lanë numër, pa porosi»)
 */
export const INBOX_FILTERS = ["owner", "awaiting", "orders", "lead", "contact"] as const;
export type InboxFilter = typeof INBOX_FILTERS[number];
export const inboxFilter = (value: unknown): InboxFilter | null => INBOX_FILTERS.find(filter => filter === value) ?? null;

/** What a business sees beside "all": orders where it sells products, contact details where it offers services. */
export function inboxFiltersFor(used: readonly string[]): InboxFilter[] {
  const orders = used.includes("products") || used.includes("orders");
  const services = used.includes("services") || used.includes("bookings");
  return ["awaiting", ...(orders ? ["orders" as const, "lead" as const] : []), ...(services || !orders ? ["contact" as const] : [])];
}

/** From what the business really has (products, orders, services, bookings); unreadable gives the general ones. */
export async function loadInboxFilters(db: SupabaseClient, businessId: string): Promise<InboxFilter[]> {
  const { data, error } = await db.rpc("business_used_modules", { p_business: businessId });
  if (error) console.warn("[inbox] filters unavailable", error.message);
  return inboxFiltersFor(Array.isArray(data) ? data.filter(item => typeof item === "string") : []);
}
