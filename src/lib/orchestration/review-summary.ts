import type { Fact, Field, Instance, Value } from "./contracts";
import { orderFields } from "./order-definition";
import { factValue } from "./definition";
import { orderQuantityField } from "./order-context";

/**
 * The lines a customer reviews before approving an order or booking. Values come from the saved facts,
 * exactly as the server will submit them; what is left out is only what the customer does not decide
 * or cannot read: catalog identifiers, the currency on its own line (it goes with the price), a
 * repeated copy of the chosen options, and the scheduling internals of a booking. Labels are not set
 * here: the reply model writes them in the conversation's language, keyed by the line id.
 */
export type ReviewLine = { id: string; field: string; value: string };

// Built-in order and booking fields are scoped as `${subject}_${name}` (orderFields, bookingFields,
// bookingManageFields for a change to an existing booking).
const builtIn = (field: Field, domain: "order" | "booking" | "bookingm") =>
  field.subject.startsWith(`${domain}_`) && field.id.startsWith(`${field.subject}_`) ? field.id.slice(field.subject.length + 1) : null;
const hidden = {
  // The delivery fee and the order total are lines of the basket's review (basketReviewLines); the submitted snapshot is not read.
  order: new Set(["productId", "currency", "options", "quantity", "fulfillmentFee", "fulfillment"]),
  booking: new Set(["serviceId", "bufferMinutes", "timezone", "confirmationMode"]),
  // The change itself is said by the review's own wording; the customer reviews the booking and the new time.
  bookingm: new Set(["action", "bookingId", "bookingRevision", "serviceId", "status", "changeable"]),
};

const amount = (n: number) => String(Math.round(n * 100) / 100);
const text = (value: Value) => Array.isArray(value) ? value.join(", ") : typeof value === "number" ? amount(value) : String(value);

export function reviewLines(fieldIds: string[], fields: Field[], facts: Record<string, Fact | undefined>): ReviewLine[] {
  const byId = new Map(fields.map(f => [f.id, f]));
  const sibling = (field: Field, name: string) => facts[`${field.subject}_${name}`]?.value;
  // What is ordered or booked first, then its quantity and price, then the customer's own details.
  const rank = (line: ReviewLine) => {
    const field = byId.get(line.id)!, name = builtIn(field, "order"), service = builtIn(field, "booking") ?? builtIn(field, "bookingm");
    return service === "serviceName" || service === "durationMinutes" ? -1 : field.subject === "customer" ? 3 : name === "unitAmount" ? 2 : name === "quantity" ? 1 : 0;
  };
  return lines().map((line, i) => ({ line, i })).sort((a, b) => rank(a.line) - rank(b.line) || a.i - b.i).map(({ line }) => line);
  function lines(): ReviewLine[] { return fieldIds.flatMap(id => {
    const field = byId.get(id), fact = facts[id];
    if (!field || !fact || fact.value === "" || (Array.isArray(fact.value) && !fact.value.length)) return [];
    // The ordered amount is reviewed once, as the order quantity below.
    if (id === orderQuantityField) return [];
    const order = builtIn(field, "order"), booking = builtIn(field, "booking"), change = builtIn(field, "bookingm");
    if (order && hidden.order.has(order) || booking && hidden.booking.has(booking) || change && hidden.bookingm.has(change)) {
      // Quantity is shown only when it is not the single item every order has.
      const quantity = order === "quantity" && typeof fact.value === "number" && fact.value !== 1;
      return quantity ? [{ id, field: field.label, value: amount(fact.value as number) }] : [];
    }
    if (order === "unitAmount" && typeof fact.value === "number") {
      const currency = sibling(field, "currency"), quantity = sibling(field, "quantity");
      if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return [];
      return [{ id, field: "Total price", value: `${amount(fact.value * (typeof quantity === "number" ? quantity : 1))} ${currency}` }];
    }
    if (booking === "durationMinutes" && typeof fact.value === "number") return [{ id, field: field.label, value: `${fact.value} min` }];
    // Yes/no answers and a received photo read the same in every language.
    if (field.type === "photo") return [{ id, field: field.label, value: "📷 ✓" }];
    if (typeof fact.value === "boolean") return [{ id, field: field.label, value: fact.value ? "✓" : "✗" }];
    return [{ id, field: field.label, value: text(factValue(field, fact.value)) }];
  }); }
}

/**
 * The basket's single review: each item's own lines (what it is, its choices, its price), then the order's total
 * when there is more than one item, then the customer's details. Read from the checkout's lines and each item's
 * saved facts, exactly as the server will submit them. Line ids are unique per item (item1_…, item2_…).
 */
export function basketReviewLines(checkout: Instance, checkoutFields: Field[], fieldIds: string[], item: (instanceId: string) => { fields: Field[]; facts: Record<string, Fact | undefined> } | undefined): ReviewLine[] {
  const { key } = orderFields(checkout.definitionId);
  let lines: { instanceId?: unknown; unitAmount?: unknown; quantity?: unknown; currency?: unknown }[] = [];
  try { const parsed = JSON.parse(String(checkout.facts[key("lines")]?.value ?? "[]")); if (Array.isArray(parsed)) lines = parsed; } catch { lines = []; }
  const out: ReviewLine[] = [];
  let total = 0, currency: string | null = null;
  lines.forEach((line, n) => {
    const read = typeof line.instanceId === "string" ? item(line.instanceId) : undefined;
    if (!read) return;
    const own = read.fields.filter(f => f.subject !== "customer" && f.id !== key("lines")).map(f => f.id);
    for (const entry of reviewLines(own, read.fields, read.facts)) out.push({ ...entry, id: `item${n + 1}_${entry.id}` });
    if (typeof line.unitAmount === "number") total += line.unitAmount * (typeof line.quantity === "number" ? line.quantity : 1);
    if (typeof line.currency === "string") currency = line.currency;
  });
  // With delivery: its fee, and the total the customer pays (items and fee), as the order will store it.
  const fee = checkout.facts[key("fulfillmentFee")]?.value;
  if (typeof fee === "number" && currency) out.push({ id: "delivery_fee", field: "Delivery fee", value: `${amount(fee)} ${currency}` });
  if ((lines.length > 1 || typeof fee === "number") && currency) out.push({ id: "basket_total", field: "Order total", value: `${amount(total + (typeof fee === "number" ? fee : 0))} ${currency}` });
  return [...out, ...reviewLines(fieldIds.filter(id => id !== key("lines")), checkoutFields, checkout.facts)];
}
