import { compileVisualProcesses } from "@/lib/orchestration/visual-definition";
import { automaticGraph, automaticReadiness } from "@/lib/orchestration/automatic-process";
import { composeOrderForProduct, orderQuantityField, type OrderProductData } from "@/lib/orchestration/order-context";
import { basketBlocks, FULFILLMENT_METHOD_FIELD, fulfillmentFields, orderFields, orderPrefix, restrictCheckout } from "@/lib/orchestration/order-definition";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";
import { digest } from "@/lib/orchestration/definition";
import type { Field, ProcessDefinition, Step } from "@/lib/orchestration/contracts";

/** One thing the agent asks or accepts when a customer orders the product. */
export type PreviewItem = {
  id: string; label: string;
  kind: "variant" | "choice" | "detail" | "question" | "photo" | "quantity" | "customer" | "delivery" | "extra";
  type: Field["type"]; required: boolean; options?: string[];
  /** A paid extra: its price on top of the unit price. */
  price?: number;
  /** Declared by the business website's catalog (changed there, not here). */
  fromWebsite: boolean;
  /** Asked only when the customer chooses one of these delivery methods (absent: asked whatever the method). */
  methods?: string[];
};
/** What the owner sees under «Si do ta marrë Agjenti porosinë». */
export type OrderPreview = {
  /** Asked of the customer, in the order the agent asks, before the order summary. */
  asked: PreviewItem[];
  /** Accepted when the customer gives it, never asked (an optional choice, a paid extra). */
  optional: PreviewItem[];
  /** Filled by the server from the product: never asked. */
  automatic: ("product" | "price" | "currency" | "quantity" | "fee")[];
  priceByVariant: boolean;
  /** The same preview always has the same signature; a change of the product's order data changes it. */
  signature: string;
};

/** The checkout's delivery questions (method, zone, payment) and which of the allowed methods ask each customer detail. */
type Delivery = { choices: Map<string, { label: string; methods?: string[] }>; detailMethods: (fieldId: string) => string[] | undefined };
function deliveryOf(definition: ProcessDefinition): Delivery | null {
  const config = definition.fulfillment;
  if (!config?.methods.length) return null;
  const { ids } = fulfillmentFields(orderPrefix(definition.id), config);
  const several = config.methods.length > 1;
  const choices = new Map<string, { label: string; methods?: string[] }>([[FULFILLMENT_METHOD_FIELD, { label: "Mënyra e dorëzimit" }]]);
  for (const m of config.methods) {
    choices.set(ids.zone(m), { label: "Zona e dërgesës", ...(several ? { methods: [m.label] } : {}) });
    choices.set(ids.payment(m), { label: "Pagesa", ...(several ? { methods: [m.label] } : {}) });
  }
  const detailMethods = (fieldId: string) => {
    if (!several) return undefined;
    const asking = config.methods.filter(m => m.customerFields.some(f => `customer_${f.key}` === fieldId));
    return asking.length && asking.length < config.methods.length ? asking.map(m => m.label) : undefined;
  };
  return { choices, detailMethods };
}
function kindOf(field: Field, data: OrderProductData, delivery: Delivery | null): PreviewItem["kind"] {
  if (field.id === orderQuantityField) return "quantity";
  if (delivery?.choices.has(field.id)) return "delivery";
  if (field.subject === "customer" && field.id.startsWith("customer_")) return "customer";
  if (field.id.startsWith("variant_")) return "variant";
  if (field.id.startsWith("addon_")) return "extra";
  if (field.type === "photo") return "photo";
  if (field.id.startsWith("ask_")) return "question";
  return data.spec && field.type === "choice" ? "choice" : "detail";
}
const item = (field: Field, data: OrderProductData, delivery: Delivery | null = null): PreviewItem => {
  const kind = kindOf(field, data, delivery);
  // A paid extra in the website's own words and price, not the agent's label.
  const addon = kind === "extra" ? data.spec?.addons.find(a => `addon_${a.id}` === field.id) : undefined;
  // The quantity is shown in the unit the price is for (m³…); the agent's own label is not the owner's.
  const choice = kind === "delivery" ? delivery!.choices.get(field.id) : undefined;
  const label = addon ? addon.name : kind === "quantity" ? data.priceUnit ?? "" : choice ? choice.label : field.label;
  const methods = choice ? choice.methods : kind === "customer" ? delivery?.detailMethods(field.id) : undefined;
  return { id: field.id, label, kind, type: field.type, required: field.required,
    ...(addon ? { price: addon.price } : {}),
    ...(field.options?.length ? { options: field.options } : {}),
    ...(methods ? { methods } : {}),
    fromWebsite: Boolean(data.spec) && !["customer", "delivery", "quantity"].includes(kind) };
};

/** The steps the agent takes after the customer names the product, up to the order summary. */
function askedAfterProduct(definition: ProcessDefinition): string[] {
  const productField = orderFields(definition.id).key("productId");
  const steps = new Map(definition.steps.map(s => [s.id, s] as const));
  const selector = definition.steps.find(s => s.kind === "collect" && s.fieldId === productField);
  const asked: string[] = [];
  let next: string | undefined = selector && "next" in selector ? selector.next : undefined;
  for (let guard = 0; next && guard < 200; guard++) {
    const step: Step | undefined = steps.get(next);
    if (!step || step.kind === "confirm" || step.kind === "end" || step.kind === "effect") break;
    if (step.kind === "collect") { asked.push(step.fieldId); next = step.next; }
    else if (step.kind === "condition") next = step.yes;
    else if (step.kind === "wait") break;
    else next = "next" in step ? (step as { next?: string }).next : undefined;
  }
  // The customer's details are asked once, by the basket's checkout, after the item is ready.
  const checkout = basketBlocks(definition)[0];
  for (const id of checkout?.checkoutSteps ?? []) {
    const step = steps.get(id);
    if (step?.kind === "collect" && !asked.includes(step.fieldId)) asked.push(step.fieldId);
  }
  return asked;
}

/**
 * The preview of the agent's order for one product: the automatic process the agent runs, composed with
 * the product's data by the same function the agent uses (composeOrderForProduct), read step by step.
 * `checkout`: the business's active delivery and payment (readCheckoutFulfillment) and this product, so the
 * checkout asks what the real one asks: the methods the product allows, their details, zone and payment.
 */
export function buildOrderPreview(data: OrderProductData, optionalCustomerFields: string[] = [],
  checkout: { fulfillment: FulfillmentConfig | null; productId: string } | null = null): OrderPreview {
  const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: true, localOrders: true, bookingCalendar: false, bookableServices: false } as Parameters<typeof automaticReadiness>[0]))!;
  const version = { id: "preview", businessId: "preview", createdAt: "preview", graph, ...(optionalCustomerFields.length ? { customerOptional: optionalCustomerFields } : {}),
    ...(checkout?.fulfillment ? { fulfillment: checkout.fulfillment } : {}) };
  const definition = compileVisualProcesses(version).find(d => d.fields.some(f => f.id === orderFields(d.id).key("productId")))!;
  const own = composeOrderForProduct(definition, data);
  // A checkout with only this product: the methods it allows, as the runtime restricts a basket.
  const composed = checkout ? restrictCheckout(own, [checkout.productId]) : own;
  const delivery = deliveryOf(composed);
  const byId = new Map(composed.fields.map(f => [f.id, f] as const));
  const askedIds = askedAfterProduct(composed);
  const asked = askedIds.flatMap(id => byId.has(id) ? [item(byId.get(id)!, data, delivery)] : []);
  // Accepted without a question: fields the product adds that the agent does not ask (a paid extra, an optional choice).
  const base = new Set(definition.fields.map(f => f.id));
  const optional = composed.fields.filter(f => !base.has(f.id) && !askedIds.includes(f.id) && f.source !== "server" && f.id !== orderQuantityField).map(f => item(f, data));
  const extrasFirst = [...optional.filter(o => o.kind !== "extra"), ...optional.filter(o => o.kind === "extra")];
  const charged = composed.fulfillment?.methods.some(m => m.feeMode !== "none") ?? false;
  const automatic: OrderPreview["automatic"] = ["product", "price", "currency", ...(data.priceUnit ? [] : ["quantity" as const]), ...(charged ? ["fee" as const] : [])];
  const shape = { asked: asked.map(a => [a.id, a.label, a.type, a.required, a.options ?? [], ...(a.methods ? [a.methods] : [])]), optional: extrasFirst.map(a => [a.id, a.label, a.type, a.options ?? []]), automatic };
  return { asked, optional: extrasFirst, automatic, priceByVariant: data.variants.some(v => v.is_active), signature: digest(shape) };
}
