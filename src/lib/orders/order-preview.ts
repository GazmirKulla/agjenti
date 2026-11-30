import { compileVisualProcesses } from "@/lib/orchestration/visual-definition";
import { automaticGraph, automaticReadiness } from "@/lib/orchestration/automatic-process";
import { composeOrderForProduct, orderQuantityField, type OrderProductData } from "@/lib/orchestration/order-context";
import { basketBlocks, orderFields } from "@/lib/orchestration/order-definition";
import { digest } from "@/lib/orchestration/definition";
import type { Field, ProcessDefinition, Step } from "@/lib/orchestration/contracts";

/** One thing the agent asks or accepts when a customer orders the product. */
export type PreviewItem = {
  id: string; label: string;
  kind: "variant" | "choice" | "detail" | "question" | "photo" | "quantity" | "customer" | "extra";
  type: Field["type"]; required: boolean; options?: string[];
  /** A paid extra: its price on top of the unit price. */
  price?: number;
  /** Declared by the business website's catalog (changed there, not here). */
  fromWebsite: boolean;
};
/** What the owner sees under «Si do ta marrë Agjenti porosinë». */
export type OrderPreview = {
  /** Asked of the customer, in the order the agent asks, before the order summary. */
  asked: PreviewItem[];
  /** Accepted when the customer gives it, never asked (an optional choice, a paid extra). */
  optional: PreviewItem[];
  /** Filled by the server from the product: never asked. */
  automatic: ("product" | "price" | "currency" | "quantity")[];
  priceByVariant: boolean;
  /** The same preview always has the same signature; a change of the product's order data changes it. */
  signature: string;
};

const CUSTOMER = new Set(["customer_name", "customer_phone", "customer_city", "customer_address", "customer_email"]);
function kindOf(field: Field, data: OrderProductData): PreviewItem["kind"] {
  if (field.id === orderQuantityField) return "quantity";
  if (CUSTOMER.has(field.id)) return "customer";
  if (field.id.startsWith("variant_")) return "variant";
  if (field.id.startsWith("addon_")) return "extra";
  if (field.type === "photo") return "photo";
  if (field.id.startsWith("ask_")) return "question";
  return data.spec && field.type === "choice" ? "choice" : "detail";
}
const item = (field: Field, data: OrderProductData): PreviewItem => {
  const kind = kindOf(field, data);
  // A paid extra in the website's own words and price, not the agent's label.
  const addon = kind === "extra" ? data.spec?.addons.find(a => `addon_${a.id}` === field.id) : undefined;
  // The quantity is shown in the unit the price is for (m³…); the agent's own label is not the owner's.
  const label = addon ? addon.name : kind === "quantity" ? data.priceUnit ?? "" : field.label;
  return { id: field.id, label, kind, type: field.type, required: field.required,
    ...(addon ? { price: addon.price } : {}),
    ...(field.options?.length ? { options: field.options } : {}),
    fromWebsite: Boolean(data.spec) && !["customer", "quantity"].includes(kind) };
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
 */
export function buildOrderPreview(data: OrderProductData, optionalCustomerFields: string[] = []): OrderPreview {
  const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: true, localOrders: true, bookingCalendar: false, bookableServices: false } as Parameters<typeof automaticReadiness>[0]))!;
  const version = { id: "preview", businessId: "preview", createdAt: "preview", graph, ...(optionalCustomerFields.length ? { customerOptional: optionalCustomerFields } : {}) };
  const definition = compileVisualProcesses(version).find(d => d.fields.some(f => f.id === orderFields(d.id).key("productId")))!;
  const composed = composeOrderForProduct(definition, data);
  const byId = new Map(composed.fields.map(f => [f.id, f] as const));
  const askedIds = askedAfterProduct(composed);
  const asked = askedIds.flatMap(id => byId.has(id) ? [item(byId.get(id)!, data)] : []);
  // Accepted without a question: fields the product adds that the agent does not ask (a paid extra, an optional choice).
  const base = new Set(definition.fields.map(f => f.id));
  const optional = composed.fields.filter(f => !base.has(f.id) && !askedIds.includes(f.id) && f.source !== "server").map(f => item(f, data));
  const extrasFirst = [...optional.filter(o => o.kind !== "extra"), ...optional.filter(o => o.kind === "extra")];
  const automatic: OrderPreview["automatic"] = ["product", "price", "currency", ...(data.priceUnit ? [] : ["quantity" as const])];
  const shape = { asked: asked.map(a => [a.id, a.label, a.type, a.required, a.options ?? []]), optional: extrasFirst.map(a => [a.id, a.label, a.type, a.options ?? []]), automatic };
  return { asked, optional: extrasFirst, automatic, priceByVariant: data.variants.some(v => v.is_active), signature: digest(shape) };
}
