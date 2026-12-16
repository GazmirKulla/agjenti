import { DELIVERY_FIELDS, MAX_METHODS, MAX_PAYMENTS, MAX_WEBSITE_RATES, METHOD_KINDS, PAYMENT_KINDS, type DeliveryFieldKey, type FulfillmentMethod, type PaymentMethod, type WebsiteRate } from "./model";

/**
 * Delivery and payment the business website declares in its catalog (contract 2.1, "fulfillment"):
 *   {"methods":[{"id","kind","label","eta"?,"notes"?,"fields":[{"key","required"}],"payments":["paymentId"]}],
 *    "payments":[{"id","kind","label","instructions"?}]}
 * A method may add "rates": the website's own fees by destination, for the Agent to tell a customer before the order
 *   [{"country":"AL"|"EUROPE"|"*","city":"Tiranë"|null,"prices":{"ALL":200,"EUR":2}}]
 * ("EUROPE": a European country without a rule of its own; "*": anywhere else; a city: its own fee in that country).
 * The website computes each order's fee (POST {orders_url}/quote); the Agent stores the methods as the website's,
 * read only, and the catalog sync keeps them in line. A declaration that breaks a rule is refused whole.
 */
export type WebsiteMethod = { externalId: string; kind: FulfillmentMethod["kind"]; label: string; eta: string | null; notes: string | null;
  customerFields: { key: DeliveryFieldKey; required: boolean }[]; paymentIds: string[]; rates: WebsiteRate[] };
export type WebsitePayment = { externalId: string; kind: PaymentMethod["kind"]; label: string; instructions: string | null };
export type WebsiteFulfillment = { methods: WebsiteMethod[]; payments: WebsitePayment[] };

export class WebsiteFulfillmentError extends Error {}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const text = (value: unknown, max: number) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  return value.trim() || null;
};
const label = (value: unknown) => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  return value.trim();
};
const id = (value: unknown) => {
  if (typeof value !== "string" || !ID.test(value)) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  return value;
};
const COUNTRY = /^(?:[A-Z]{2}|EUROPE|\*)$/, CURRENCY = /^[A-Z]{3}$/;
/** A method's rates: each place once, a city only within a country, at least one price per rule. */
function readRates(raw: unknown): WebsiteRate[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_WEBSITE_RATES) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  const rates = raw.map(r => {
    const row = (r ?? {}) as Record<string, unknown>;
    const country = row.country, city = text(row.city, 80), prices = row.prices;
    if (typeof country !== "string" || !COUNTRY.test(country) || city !== null && !/^[A-Z]{2}$/.test(country)
      || !prices || typeof prices !== "object" || Array.isArray(prices)) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    const entries = Object.entries(prices as Record<string, unknown>);
    if (!entries.length || entries.length > 10 || entries.some(([code, fee]) => !CURRENCY.test(code) || typeof fee !== "number" || !Number.isFinite(fee) || fee < 0 || fee > 1e9))
      throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    return { country, city, prices: Object.fromEntries(entries.map(([code, fee]) => [code, Math.round((fee as number) * 100) / 100])) };
  });
  if (!distinct(rates.map(r => `${r.country}/${r.city ?? ""}`))) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  return rates;
}
const distinct = (values: string[]) => new Set(values.map(v => v.toLowerCase())).size === values.length;

/** Null when the catalog declares no delivery (then the website's methods are removed); throws on a broken declaration. */
export function readWebsiteFulfillment(raw: unknown): WebsiteFulfillment | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  const { methods, payments = [] } = raw as { methods?: unknown; payments?: unknown };
  if (!Array.isArray(methods) || !Array.isArray(payments) || methods.length > MAX_METHODS || payments.length > MAX_PAYMENTS)
    throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  if (!methods.length) return null;
  const readPayments: WebsitePayment[] = payments.map(p => {
    const row = (p ?? {}) as Record<string, unknown>;
    if (!PAYMENT_KINDS.includes(row.kind as PaymentMethod["kind"])) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    return { externalId: id(row.id), kind: row.kind as PaymentMethod["kind"], label: label(row.label), instructions: text(row.instructions, 500) };
  });
  const readMethods: WebsiteMethod[] = methods.map(m => {
    const row = (m ?? {}) as Record<string, unknown>;
    if (!METHOD_KINDS.includes(row.kind as FulfillmentMethod["kind"])) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    const fields = row.fields ?? [], paymentIds = row.payments ?? [];
    if (!Array.isArray(fields) || !Array.isArray(paymentIds)) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    const customerFields = fields.map(f => {
      const field = (f ?? {}) as { key?: unknown; required?: unknown };
      if (!DELIVERY_FIELDS.includes(field.key as DeliveryFieldKey) || typeof field.required !== "boolean") throw new WebsiteFulfillmentError("invalid_website_fulfillment");
      return { key: field.key as DeliveryFieldKey, required: field.required };
    });
    if (!distinct(customerFields.map(f => f.key))) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    const ids = paymentIds.map(id);
    if (ids.some(pid => !readPayments.some(p => p.externalId === pid)) || !distinct(ids)) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
    return { externalId: id(row.id), kind: row.kind as FulfillmentMethod["kind"], label: label(row.label), eta: text(row.eta, 120), notes: text(row.notes, 500),
      customerFields, paymentIds: ids, rates: readRates(row.rates) };
  });
  if (!distinct(readMethods.map(m => m.externalId)) || !distinct(readMethods.map(m => m.label))
    || !distinct(readPayments.map(p => p.externalId)) || !distinct(readPayments.map(p => p.label))) throw new WebsiteFulfillmentError("invalid_website_fulfillment");
  return { methods: readMethods, payments: readPayments };
}
