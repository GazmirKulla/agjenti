import { DELIVERY_FIELDS, type DeliveryFieldKey } from "@/lib/fulfillment/model";

/**
 * How an order is delivered and paid, as staff see it on the web panel and in the app: the snapshot the customer
 * confirmed (method, zone, details, payment), the items total and the fee, and the parcel at the courier when there
 * is one. Null for orders placed before delivery was configured.
 */
export type OrderFulfillmentView = {
  method: string | null;
  kind: string | null;
  zone: string | null;
  eta: string | null;
  payment: string | null;
  paymentInstructions: string | null;
  itemsTotal: number | null;
  fee: number | null;
  /** The method's details in the catalog's order (city, address, zip…), only those the order holds. */
  details: { key: DeliveryFieldKey; label: string; value: string }[];
};

export const deliveryFieldLabels: Record<DeliveryFieldKey, string> = {
  city: "Qyteti", address: "Adresa", zip: "Kodi postar", floor: "Kati / apartamenti", landmark: "Pika referuese", email: "Email-i", note: "Shënim për dërgesën", country: "Shteti",
};

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : null;
const amount = (value: unknown) => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;

export function orderFulfillmentView(row: { fulfillment?: unknown; delivery?: unknown; payment?: unknown; items_amount?: unknown; fulfillment_fee?: unknown }): OrderFulfillmentView | null {
  const f = row.fulfillment && typeof row.fulfillment === "object" ? row.fulfillment as Record<string, unknown> : null;
  const p = row.payment && typeof row.payment === "object" ? row.payment as Record<string, unknown> : null;
  const d = row.delivery && typeof row.delivery === "object" ? row.delivery as Record<string, unknown> : {};
  const fee = amount(row.fulfillment_fee);
  if (!f && !p && fee === null) return null;
  return {
    method: text(f?.label), kind: text(f?.kind), zone: text(f?.zone), eta: text(f?.eta),
    payment: text(p?.label), paymentInstructions: text(p?.instructions),
    itemsTotal: amount(row.items_amount), fee,
    details: DELIVERY_FIELDS.flatMap(key => { const value = text(d[key]); return value ? [{ key, label: deliveryFieldLabels[key], value }] : []; }),
  };
}
