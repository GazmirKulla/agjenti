/**
 * The order statuses Agjenti keeps (orders.status), one definition for the panel, the owner's readings, the inbox
 * suggestion and the customer agent: the label people see and what the status proves. None of them says the order was
 * prepared, shipped or delivered: that is known only from the business website's own status, the courier's parcel
 * status, or what the business or the customer said.
 */
export const ORDER_STATUSES = {
  draft: { label: "Draft", meaning: "Not an order yet: the customer has not confirmed it." },
  confirmed: { label: "E konfirmuar", meaning: "The customer confirmed it and it is saved in Agjenti; no order system has accepted it. On its own it says nothing about preparation, shipping or delivery." },
  submitted: { label: "E përcjellë", meaning: "Forwarded to the business's order system, which accepted it. On its own it says nothing about preparation, shipping or delivery to the customer." },
  failed: { label: "Dështoi", meaning: "The business's order system refused it: it is not an order there." },
  pending_reconciliation: { label: "Dërgim i paverifikuar — kërkon kontroll", meaning: "Sent to the business's order system without a clear answer: whether the order exists there is unknown until staff verify it." },
} as const;
export type OrderStatus = keyof typeof ORDER_STATUSES;

const known = (status: string): status is OrderStatus => Object.prototype.hasOwnProperty.call(ORDER_STATUSES, status);
export const orderStatusLabel = (status: string) => known(status) ? ORDER_STATUSES[status].label : status;
export const orderStatusMeaning = (status: string) => known(status) ? ORDER_STATUSES[status].meaning : null;

/** The latest recorded change of an order: Agjenti's own update, the website's status or the courier's parcel status. */
export function lastOrderChange(...times: (string | null | undefined)[]): string | null {
  const valid = times.filter((t): t is string => typeof t === "string" && Number.isFinite(Date.parse(t)));
  return valid.length ? valid.reduce((a, b) => Date.parse(b) > Date.parse(a) ? b : a) : null;
}

/**
 * The order's current state, one answer for every reader: the latest status recorded by the business's website or by
 * the courier, whichever changed last (the courier's when neither has a time); without either, Agjenti's own status
 * with what it proves. A later source supersedes an earlier one, so a reader never weighs two states against each
 * other. Which source it came from is kept, because only Agjenti's own status needs its meaning to be read safely.
 */
export function orderCurrentState(order: { status: string; websiteStatus?: { label: string; at?: string | null } | null; shipment?: { status: string | null; statusAt: string | null } | null }) {
  const time = (at?: string | null) => at && Number.isFinite(Date.parse(at)) ? Date.parse(at) : -Infinity;
  const courier = order.shipment?.status ? { source: "courier" as const, label: order.shipment.status, at: order.shipment.statusAt ?? null } : null;
  const website = order.websiteStatus?.label ? { source: "business_website" as const, label: order.websiteStatus.label, at: order.websiteStatus.at ?? null } : null;
  const recorded = courier && website ? (time(website.at) > time(courier.at) ? website : courier) : courier ?? website;
  const state: { source: "business_website" | "courier" | "agjenti"; label: string; at: string | null; meaning: string | null } = recorded
    ? { ...recorded, meaning: null }
    : { source: "agjenti", label: orderStatusLabel(order.status), at: null, meaning: orderStatusMeaning(order.status) };
  return state;
}
export type OrderCurrentState = ReturnType<typeof orderCurrentState>;

export type OrderFactsInput = {
  id: string; orderNumber: number; status: string; items: unknown; createdAt: string; updatedAt?: string | null;
  total?: number | null; currency?: string | null; sent?: boolean; removedFromWebsite?: boolean;
  websiteStatus?: { key: string; label: string; at?: string | null } | null;
  shipment?: { courier: string; status: string | null; statusAt: string | null } | null;
  fulfillment?: { method: string | null; payment: string | null } | null;
};

/**
 * One order as a model reasoning about the business reads it: its current state (orderCurrentState), Agjenti's status
 * with what it proves, and every operational fact Agjenti holds (website status, parcel, removal, last change). `ref` is what a reading cites for this order.
 * Contact and address details stay out: they are not evidence about the order's progress.
 */
export function orderFacts(order: OrderFactsInput, now = Date.now()) {
  const lastChangeAt = lastOrderChange(order.updatedAt, order.createdAt, order.websiteStatus?.at, order.shipment?.statusAt);
  return {
    ref: `order:${order.id}`,
    number: order.orderNumber,
    status: order.status,
    statusLabel: orderStatusLabel(order.status),
    statusMeaning: orderStatusMeaning(order.status),
    currentState: orderCurrentState(order),
    items: order.items,
    ...(order.total != null ? { total: order.total, currency: order.currency ?? null } : {}),
    createdAt: order.createdAt,
    lastChangeAt,
    daysSinceLastChange: lastChangeAt ? Math.floor((now - Date.parse(lastChangeAt)) / 86_400_000) : null,
    onBusinessWebsite: order.sent === true,
    ...(order.removedFromWebsite ? { removedFromWebsite: true } : {}),
    websiteStatus: order.websiteStatus ? { label: order.websiteStatus.label, at: order.websiteStatus.at ?? null } : null,
    shipment: order.shipment ? { courier: order.shipment.courier, status: order.shipment.status, statusAt: order.shipment.statusAt } : null,
    ...(order.fulfillment?.method || order.fulfillment?.payment ? { delivery: { method: order.fulfillment.method, payment: order.fulfillment.payment } } : {}),
  };
}
export type OrderFacts = ReturnType<typeof orderFacts>;
