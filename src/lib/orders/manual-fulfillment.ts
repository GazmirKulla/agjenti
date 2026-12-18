import { createServiceSupabase } from "@/lib/supabase/service";
import { activeFulfillment, locationZone, quoteFulfillment, readOfferedFulfillment, WEBSITE_FEE, type FulfillmentConfig, type FulfillmentMethod } from "@/lib/fulfillment/config";
import { quoteWebsiteFulfillment } from "@/lib/fulfillment/website-quote";
import { deliveryFieldLabels } from "./fulfillment-view";
import { placeLabel, placesNamed } from "@/lib/places";
import { countryOptions, type CountryOption } from "@/lib/places/countries";
import type { FulfillmentQuoteRequest } from "@/lib/orchestration/contracts";
import type { ManualOrderLine } from "./manual";

/**
 * Delivery for an order the staff record from a conversation, by the same rules as the Agent's checkout: the
 * business's active methods (a website's own, when its orders go there), the customer's place from the list for a
 * fee by destination, and the website's own fee for a website method. The fee shown is the one the order keeps:
 * the database computes it again (order_fulfillment) and refuses the order when it changed.
 */
export type ManualDeliveryMethod = {
  id: string; label: string; feeMode: FulfillmentMethod["feeMode"];
  /** options: the values to choose from (the country), each stored by its name. */
  fields: { key: string; label: string; required: boolean; options?: CountryOption[] }[];
  zones: { id: string; label: string }[];
  payments: { id: string; label: string }[];
};

export async function readManualDelivery(businessId: string): Promise<ManualDeliveryMethod[]> {
  const config = activeFulfillment((await readOfferedFulfillment(businessId)).config);
  return (config?.methods ?? []).map(m => ({
    id: m.id, label: m.label, feeMode: m.feeMode,
    // The country is a list (stored by its name, as the free text was): the app and the web show a picker.
    fields: m.customerFields.map(f => ({ key: f.key, label: deliveryFieldLabels[f.key], required: f.required,
      ...(f.key === "country" ? { options: countryOptions() } : {}) })),
    zones: m.feeMode === "zone" ? m.zones.map(z => ({ id: z.id, label: z.label })) : [],
    payments: m.paymentIds.flatMap(id => config!.payments.filter(p => p.id === id).map(p => ({ id: p.id, label: p.label }))),
  }));
}

export type ManualDeliveryInput = {
  businessId: string; conversationId: string; lines: ManualOrderLine[]; currency: string | null;
  methodId: string; zoneId: string | null; paymentId: string | null; fields: Record<string, string>;
};
/** fulfillment: what the order sends (the database's order_fulfillment input); places: the list's places the city may be. */
export type ManualDeliveryQuote =
  | { ok: true; fee: number; currency: string | null; itemsTotal: number; city: string | null; fulfillment: Record<string, unknown> }
  | { ok: false; error: string; places?: string[] };

const fail = (error: string, places?: string[]): ManualDeliveryQuote => ({ ok: false, error, ...(places ? { places } : {}) });

/** The items as the database prices them for this order (manual_order_line: catalog price, variant, currency). */
async function pricedLines(input: ManualDeliveryInput) {
  const db = createServiceSupabase();
  const priced: { productId: string; quantity: number; unitAmount: number; lineTotal: number; currency: string | null }[] = [];
  for (const [index, line] of input.lines.entries()) {
    const { data, error } = await db.rpc("manual_order_line", { p_business: input.businessId, p_conversation: input.conversationId, p_index: index + 1,
      p_line: { productId: line.productId, variantId: line.variantId ?? null, quantity: line.quantity, selection: line.selection ?? null, ...(input.currency ? { currency: input.currency } : {}) } });
    const row = data as Record<string, unknown> | null;
    if (error || !row) return null;
    priced.push({ productId: String(row.product_id), quantity: Number(row.quantity), unitAmount: Number(row.unit_amount), lineTotal: Number(row.line_total),
      currency: typeof row.currency === "string" ? row.currency : null });
  }
  return priced;
}

export async function quoteManualDelivery(input: ManualDeliveryInput): Promise<ManualDeliveryQuote> {
  let config: FulfillmentConfig | null;
  try { config = activeFulfillment((await readOfferedFulfillment(input.businessId)).config); }
  catch { return fail("Dorëzimi dhe pagesa nuk u lexuan. Provo përsëri."); }
  const method = config?.methods.find(m => m.id === input.methodId);
  if (!config || !method) return fail("Kjo mënyrë dërgese nuk është më aktive. Rifresko formularin.");
  const payments = method.paymentIds.flatMap(id => config!.payments.filter(p => p.id === id));
  const payment = payments.length === 1 ? payments[0] : payments.find(p => p.id === input.paymentId);
  if (payments.length && !payment) return fail("Zgjidh mënyrën e pagesës.");
  const fields: Record<string, string> = {};
  for (const f of method.customerFields) {
    const value = input.fields[f.key]?.trim().slice(0, 500);
    if (value) fields[f.key] = value;
    else if (f.required) return fail(`Plotëso: ${deliveryFieldLabels[f.key]}.`);
  }
  let zoneId: string | null = null, place: ReturnType<typeof placesNamed>[number] | null = null;
  if (method.feeMode === "location") {
    // The fee follows the customer's place: one place of the list, never a guess between several.
    const named = placesNamed(fields.city ?? "");
    if (named.length > 1) return fail("Ky emër gjendet në disa vende. Zgjidh njërin.", named.slice(0, 8).map(placeLabel));
    if (!named.length) return fail("Qyteti nuk u gjet në listë. Shkruaje si p.sh. “Kashar”, “Ishëm” ose “Prishtinë”.");
    place = named[0];
    fields.city = placeLabel(place);
    zoneId = locationZone(method, config.origin, place.id)?.id ?? null;
    if (!zoneId) return fail(`${method.label} nuk ka tarifë për ${placeLabel(place)}. Shtoje te Porositë → Cilësimet → Dorëzimi dhe pagesa.`);
  } else if (method.feeMode === "zone") {
    zoneId = method.zones.find(z => z.id === input.zoneId)?.id ?? null;
    if (!zoneId) return fail("Zgjidh zonën e dërgesës.");
  }
  const lines = await pricedLines(input);
  if (!lines) return fail("Artikujt nuk u llogaritën. Kontrollo produktet dhe zgjedhjet.");
  const currency = lines.find(l => l.currency)?.currency ?? null;
  const itemsTotal = Math.round(lines.reduce((sum, l) => sum + l.lineTotal, 0) * 100) / 100;
  let fee: number | null;
  if (method.feeMode === WEBSITE_FEE) {
    if (!method.externalId || payment && !payment.externalId) return fail("Kjo mënyrë dërgese nuk vjen nga webi i biznesit. Rifresko formularin.");
    const request: FulfillmentQuoteRequest = { methodId: method.externalId, kind: method.kind, label: method.label, paymentId: payment?.externalId ?? null,
      fields, currency, lines: lines.map(l => ({ productId: l.productId, quantity: l.quantity, unitAmount: l.unitAmount })) };
    fee = await quoteWebsiteFulfillment(input.businessId, request).catch(() => null);
    if (fee === null) return fail("Webi i biznesit nuk e dha tarifën e dërgesës. Provo përsëri pas pak.");
  } else {
    fee = quoteFulfillment(method, zoneId, itemsTotal, currency);
    if (fee === null) return fail(`${method.label} nuk ka tarifë në ${currency ?? "monedhën e porosisë"}. Shtoje te Porositë → Cilësimet → Dorëzimi dhe pagesa.`);
  }
  return { ok: true, fee, currency, itemsTotal, city: fields.city ?? null, fulfillment: { methodId: method.id, zoneId, paymentId: payment?.id ?? null, fee, fields,
    ...(place ? { place: { id: place.id, name: place.name, municipality: place.municipality, country: place.country } } : {}) } };
}
