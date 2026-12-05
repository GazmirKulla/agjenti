/**
 * Delivery and payment, as the business configured them (spec "Dorëzimi dhe pagesa", phase 1). The database
 * (save_fulfillment_config, order_fulfillment) checks the same rules; this module computes
 * the fee the customer reviews and validates what the settings page and the Assistant save.
 */
export const DELIVERY_FIELDS = ["city", "address", "zip", "floor", "landmark", "email", "note", "country"] as const;
export type DeliveryFieldKey = typeof DELIVERY_FIELDS[number];
export const METHOD_KINDS = ["courier", "pickup", "digital", "onsite"] as const;
/** The fee modes an owner configures; a website's own method has the fee mode "external" (see WEBSITE_FEE). */
export const FEE_MODES = ["none", "flat", "zone"] as const;
/** The fee of a method the business website declared: the website computes it before the customer's review. */
export const WEBSITE_FEE = "external" as const;
export const PAYMENT_KINDS = ["cash_on_delivery", "bank_transfer", "pok", "pay_on_pickup"] as const;
export const MAX_METHODS = 10, MAX_PAYMENTS = 10, MAX_ZONES = 30;

export type FulfillmentZone = { id: string; label: string; fee: number; eta: string | null; isFallback: boolean };
export type FulfillmentMethod = {
  id: string; kind: typeof METHOD_KINDS[number]; label: string; isActive: boolean;
  feeMode: typeof FEE_MODES[number] | typeof WEBSITE_FEE; flatFee: number | null; freeAbove: number | null; eta: string | null; notes: string | null;
  customerFields: { key: DeliveryFieldKey; required: boolean }[];
  zones: FulfillmentZone[]; paymentIds: string[];
  /** The website's own id, for a method the business website declared (read only here; it changes on the website). */
  externalId?: string | null;
};
export type PaymentMethod = { id: string; kind: typeof PAYMENT_KINDS[number]; label: string; instructions: string | null; isActive: boolean; externalId?: string | null };
export type FulfillmentConfig = { methods: FulfillmentMethod[]; payments: PaymentMethod[];
  /** For the checkout only: the methods each limited product allows (products.fulfillment_method_ids); a product not
   * listed allows every method. The database checks the same rule (fulfillment_not_allowed). */
  productMethods?: Record<string, string[]>;
};
/** A method as the product form offers it, for limiting a product to some methods. */
export type ProductDeliveryMethod = Pick<FulfillmentMethod, "id" | "label" | "kind" | "isActive">;
/** At most this many products limited to some methods are read for a conversation's checkout. */
export const MAX_LIMITED_PRODUCTS = 5000;

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/** What the customer can choose: active methods, each with its active payments. Null when nothing is configured (orders as before). */
export function activeFulfillment(config: FulfillmentConfig | null | undefined): FulfillmentConfig | null {
  if (!config) return null;
  const payments = config.payments.filter(p => p.isActive);
  const methods = config.methods.filter(m => m.isActive).map(m => ({ ...m, paymentIds: m.paymentIds.filter(id => payments.some(p => p.id === id)) }));
  return methods.length ? { methods, payments } : null;
}

/** A business whose orders go to its website (orders_url) offers only the website's own methods and payments: the
 * website delivers those orders, so the Agent's own methods (kept from before the link) are not offered. */
export function forWebsiteOrders(config: FulfillmentConfig): FulfillmentConfig {
  const payments = config.payments.filter(p => p.externalId);
  return { methods: config.methods.filter(m => m.externalId).map(m => ({ ...m, paymentIds: m.paymentIds.filter(id => payments.some(p => p.id === id)) })), payments };
}

/** The methods every one of these products allows (the configuration's own order); all of them when none is limited. */
export function methodsForProducts(config: FulfillmentConfig, productIds: readonly string[]): FulfillmentMethod[] {
  const limits = productIds.flatMap(id => config.productMethods?.[id] ? [config.productMethods[id]] : []);
  return config.methods.filter(m => limits.every(allowed => allowed.includes(m.id)));
}

/** A product's own delivery limit as the product form sends it: null for every method, or the chosen ids of this
 * business's methods (at least one). Returns the error code for anything else. */
export function productMethodsError(ids: readonly string[] | null, methods: readonly Pick<FulfillmentMethod, "id">[]): string | null {
  if (ids === null) return null;
  if (!ids.length) return "product_methods_required";
  if (ids.length > MAX_METHODS || new Set(ids).size !== ids.length || ids.some(id => !uuidPattern.test(id) || !methods.some(m => m.id === id))) return "invalid_product_methods";
  return null;
}

/** Whether the business website declared these methods: they change there, and the website computes their fee. */
export const fromWebsite = (config: FulfillmentConfig | null | undefined) =>
  Boolean(config?.methods.some(m => m.externalId) || config?.payments.some(p => p.externalId));

/** The fee of a method (and zone) for an items total; the same rule as order_fulfillment. Null for a website's
 * method, whose fee only the website computes. */
export function quoteFulfillment(method: FulfillmentMethod, zoneId: string | null, itemsTotal: number): number | null {
  if (method.feeMode === WEBSITE_FEE) return null;
  let fee: number;
  if (method.feeMode === "zone") {
    const zone = method.zones.find(z => z.id === zoneId);
    if (!zone) return null;
    fee = zone.fee;
  } else fee = method.feeMode === "flat" ? method.flatFee ?? 0 : 0;
  return method.freeAbove !== null && itemsTotal >= method.freeAbove ? 0 : fee;
}

/** Validates a configuration from the settings page or the Assistant; returns the error code or null. */
export function fulfillmentConfigError(value: unknown): string | null {
  if (!value || typeof value !== "object") return "invalid_fulfillment_config";
  const { methods, payments } = value as Partial<FulfillmentConfig>;
  if (!Array.isArray(methods) || !Array.isArray(payments) || methods.length > MAX_METHODS || payments.length > MAX_PAYMENTS) return "invalid_fulfillment_config";
  const label = (s: unknown) => typeof s === "string" && s.trim().length >= 1 && s.trim().length <= 80;
  const short = (s: unknown, max: number) => s === null || s === undefined || typeof s === "string" && s.length <= max;
  const money = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e9;
  const unique = (list: string[]) => new Set(list.map(s => s.trim().toLowerCase())).size === list.length;
  for (const p of payments) if (!p || !uuidPattern.test(p.id) || !PAYMENT_KINDS.includes(p.kind) || !label(p.label) || !short(p.instructions, 500)) return "invalid_payment_method";
  if (!unique(payments.map(p => p.label)) || !unique(payments.map(p => p.id))) return "duplicate_label";
  for (const m of methods) {
    if (!m || !uuidPattern.test(m.id) || !METHOD_KINDS.includes(m.kind) || !label(m.label) || !(FEE_MODES as readonly string[]).includes(m.feeMode) || !short(m.eta, 120) || !short(m.notes, 500)) return "invalid_fulfillment_method";
    if (m.feeMode === "flat" && !money(m.flatFee)) return "invalid_fee";
    if (m.freeAbove !== null && m.freeAbove !== undefined && !(money(m.freeAbove) && m.freeAbove > 0)) return "invalid_fee";
    if (!Array.isArray(m.customerFields) || m.customerFields.some(f => !DELIVERY_FIELDS.includes(f?.key) || typeof f.required !== "boolean")
      || new Set(m.customerFields.map(f => f.key)).size !== m.customerFields.length) return "invalid_fulfillment_field";
    if (!Array.isArray(m.zones) || m.zones.length > MAX_ZONES || m.feeMode === "zone" && !m.zones.length) return "fulfillment_zones_required";
    if (m.zones.some(z => !z || !uuidPattern.test(z.id) || !label(z.label) || !money(z.fee) || !short(z.eta, 120)) || !unique(m.zones.map(z => z.label))
      || m.zones.filter(z => z.isFallback).length > 1) return "invalid_zone";
    if (!Array.isArray(m.paymentIds) || m.paymentIds.some(id => !payments.some(p => p.id === id))) return "invalid_payment_method";
  }
  if (!unique(methods.map(m => m.label)) || !unique(methods.map(m => m.id))) return "duplicate_label";
  return null;
}


/** The configuration as the agent reads it: what it may say about delivery and payment, and nothing else.
 * `productIds`: the catalog products in this turn's context; those limited to some methods are listed with them. */
export function fulfillmentForAgent(config: FulfillmentConfig | null, productIds: readonly string[] = []) {
  const active = activeFulfillment(config);
  if (!active) return null;
  const limits = productIds.flatMap(id => config?.productMethods?.[id]
    ? [{ productId: id, methods: active.methods.filter(m => config.productMethods![id].includes(m.id)).map(m => m.label) }] : []);
  return {
    ...(limits.length ? { productLimits: limits } : {}),
    methods: active.methods.map(m => ({
      kind: m.kind, label: m.label, eta: m.eta, notes: m.notes,
      fee: m.feeMode === "none" ? 0 : m.feeMode === "flat" ? m.flatFee : null,
      // The website computes this method's fee for the order: it is known at the review, never before.
      ...(m.feeMode === WEBSITE_FEE ? { feeComputedByWebsite: true } : {}),
      zones: m.feeMode === "zone" ? m.zones.map(z => ({ label: z.label, fee: z.fee, eta: z.eta, otherPlaces: z.isFallback })) : undefined,
      freeAbove: m.freeAbove, asks: m.customerFields.map(f => f.key),
      payments: m.paymentIds.map(id => active.payments.find(p => p.id === id)!.label),
    })),
    payments: active.payments.map(p => ({ kind: p.kind, label: p.label, instructions: p.instructions })),
  };
}

export const kindNames: Record<FulfillmentMethod["kind"], string> = { courier: "korrier", pickup: "marrje në dyqan", digital: "dixhitale", onsite: "në vend" };
const fieldNames: Record<DeliveryFieldKey, string> = { city: "qyteti", address: "adresa", zip: "kodi postar", floor: "kati", landmark: "pika referuese", email: "email-i", note: "shënimi", country: "shteti" };
/** One line per method, in Albanian, for the owner's review of a change. */
export function describeFulfillment(config: FulfillmentConfig): string {
  if (!config.methods.length) return "Asnjë mënyrë (porositë kërkojnë emrin, telefonin, qytetin dhe adresën si më parë)";
  return config.methods.map(m => {
    const fee = m.feeMode === "zone" ? `zona: ${m.zones.map(z => `${z.label} ${z.fee}${z.isFallback ? " (të tjera)" : ""}`).join(", ")}`
      : m.feeMode === "flat" ? `tarifa ${m.flatFee}` : m.feeMode === WEBSITE_FEE ? "tarifa nga webi" : "pa tarifë";
    const payments = m.paymentIds.map(id => config.payments.find(p => p.id === id)?.label).filter(Boolean).join(", ");
    return `${m.label}${m.isActive ? "" : " (joaktive)"} — ${kindNames[m.kind]}, ${fee}${m.freeAbove ? `, falas mbi ${m.freeAbove}` : ""}`
      + `; kërkon: ${m.customerFields.map(f => fieldNames[f.key] + (f.required ? "" : " (opsionale)")).join(", ") || "asgjë"}; pagesa: ${payments || "—"}`;
  }).join(" | ");
}
