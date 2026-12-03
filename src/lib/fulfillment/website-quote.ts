import { createServiceSupabase } from "@/lib/supabase/service";
import { quoteExternalOrder } from "@/lib/integrations/zana";
import type { FulfillmentQuoteRequest } from "@/lib/orchestration/contracts";

/** How long a customer turn waits for the website's fee. */
const QUOTE_TIMEOUT_MS = 8000;

/**
 * The quote body of contract 2.1 (POST {orders_url}/quote): the items with the website's product ids, quantity and
 * price; the website's delivery method with the customer's details; the website's payment. Null when an item is not
 * one of the website's products: then there is nothing it can price.
 */
export async function websiteQuoteBody(businessId: string, request: FulfillmentQuoteRequest): Promise<Record<string, unknown> | null> {
  const ids = [...new Set(request.lines.map(l => l.productId))];
  const { data, error } = await createServiceSupabase().from("products").select("id,external_id")
    .eq("business_id", businessId).in("id", ids);
  if (error) throw new Error("products_unavailable");
  const external = new Map((data ?? []).filter(p => p.external_id).map(p => [p.id as string, p.external_id as string]));
  if (ids.some(id => !external.has(id))) return null;
  const items = request.lines.map(l => ({ productId: external.get(l.productId)!, quantity: l.quantity, unitAmount: l.unitAmount }));
  return {
    version: 2, currency: request.currency, items,
    expectedTotal: Math.round(request.lines.reduce((sum, l) => sum + l.unitAmount * l.quantity, 0) * 100) / 100,
    fulfillment: { methodId: request.methodId, kind: request.kind, label: request.label, fields: request.fields },
    payment: request.paymentId ? { methodId: request.paymentId } : null,
  };
}

/** The website's delivery fee for this order, or null: the Agent never states a fee the website did not give. */
export async function quoteWebsiteFulfillment(businessId: string, request: FulfillmentQuoteRequest): Promise<number | null> {
  const payload = await websiteQuoteBody(businessId, request);
  if (!payload) return null;
  const quote = await quoteExternalOrder({ businessId, payload, timeoutMs: QUOTE_TIMEOUT_MS });
  return quote.ok ? quote.shipping : null;
}
