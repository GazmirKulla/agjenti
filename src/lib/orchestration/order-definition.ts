import type { Field, ProcessDefinition, Step, ToolPolicy } from "./contracts";
import { digest } from "./definition";
/** Bounds of an order quantity; the database checks the same (order_unit_quantity_ok). A product
 * without a price unit is always one item; one priced per unit (m³, m…) takes up to three decimals. */
export const orderQuantityBounds = { min: 0.001, max: 100000, step: 0.001 } as const;
export const orderInputNames = ["productId", "productName", "unitAmount", "currency", "quantity", "options", "lines", "name", "phone", "city", "address"] as const;
/** At most this many items in one order; the database checks the same (submit_process_order). */
export const MAX_BASKET_LINES = 10;
/** The wait of an item that is ready for the basket's single review and order. */
export const BASKET_EVENT = "order_checkout";
/** Customer details a business may make optional; the name is always asked. */
export const OPTIONAL_CUSTOMER_FIELDS = ["phone", "city", "address"] as const;
/** `optional`: the business's optional customer details (businesses.optional_customer_fields); an authored field keeps its own setting. */
export function orderFields(flowId: string, authored: Field[] = [], profileFields?: string[], optional: readonly string[] = []) {
  const prefix = `order_${digest(flowId).slice(0, 16)}`;
  const key = (name: string) => `${prefix}_${name}`;
  const customerKeys = profileFields ?? ["name", "phone", "city", "address"];
  const customer = customerKeys.map(name => authored.find(f => f.id === `customer_${name}`) ?? {
    id: `customer_${name}`, subject: "customer", label: name, type: name === "phone" ? "phone" : name === "email" ? "email" : "text", required: !optional.includes(name),
    ...(name === "name" ? { min: 2, max: 120 } : {}),
  } as Field);
  const fields: Field[] = [
    { id: key("productId"), subject: prefix, label: "Product identifier from verified catalog", type: "text", min: 36, max: 36, required: true },
    { id: key("productName"), subject: prefix, label: "Product", type: "text", source: "server", required: true },
    ...customer,
    ...(profileFields ? [] : [
      { id: key("unitAmount"), label: "Unit price", type: "number", min: 0 },
      { id: key("currency"), label: "Currency", type: "text", min: 3, max: 3 },
      { id: key("quantity"), label: "Quantity", type: "number", ...orderQuantityBounds },
      { id: key("options"), label: "Configured product options", type: "text", max: 16000 },
    ].map(f => ({ ...f, subject: prefix, source: "server", required: true }) as Field)),
    // The basket: every ready item of this order, as the server reads it (one JSON line per item).
    ...(profileFields ? [] : [{ id: key("lines"), subject: prefix, label: "Items in this order", type: "text", source: "server", required: false, max: 200000 } as Field]),
  ];
  const inputField = (name: string) => ["name", "phone", "city", "address"].includes(name) ? `customer_${name}` : key(name);
  return { key, fields, customer, inputField };
}
/**
 * The end of an order flow. An item (an instance with a product) refreshes its terms and waits, ready, in the
 * conversation's basket. The basket's checkout (an instance of the same flow without a product, started by the
 * server) collects the customer's details, reviews every ready item at once and creates one order with them all.
 * A collection-only flow keeps a single review of its one request.
 */
export function finishOrder(flowId: string, terminal: string, label: string, fields: Field[], collectionOnly = false, profileFields?: string[]): Step[] {
  const { key, customer, inputField } = orderFields(flowId, fields, collectionOnly ? profileFields ?? [] : undefined);
  const id = (name: string) => `order_${digest([flowId, terminal]).slice(0, 16)}_${name}`;
  const review = id("review"), effect = id("create"), done = id("done"), failed = id("failed"), declined = id("declined");
  const collect = (next: string) => customer.map((f, i): Step => ({ id: id(`collect_${i}`), kind: "collect", fieldId: f.id, prompt: f.label, next: i + 1 < customer.length ? id(`collect_${i + 1}`) : next }));
  if (collectionOnly) {
    const required = [key("productId"), key("productName"), ...customer.map(f => f.id)];
    return [
      { id: terminal, kind: "condition", fieldId: key("productId"), operator: "present", yes: customer.length ? id("collect_0") : review, no: done },
      ...collect(review),
      { id: review, kind: "confirm", fieldIds: fields.map(f => f.id), requiredFieldIds: required, label: "Review the collected request. No order will be placed.", yes: effect, no: declined },
      { id: effect, kind: "message", text: "Request collected only. No order was created or sent.", next: done },
      { id: declined, kind: "end", label: "The order request was declined. No order was submitted." },
      { id: done, kind: "end", label },
    ];
  }
  const ready = id("ready"), terms = id("terms"), itemDone = id("item_done"), itemExpired = id("item_expired");
  const reviewed = [key("lines"), ...customer.map(f => f.id)];
  return [
    { id: terminal, kind: "condition", fieldId: key("productId"), operator: "present", yes: terms, no: customer.length ? id("collect_0") : review },
    // The item: its current terms, then ready in the basket until the checkout's order includes it.
    { id: terms, kind: "resolve", fieldIds: ["productName", "unitAmount", "currency", "quantity", "options"].map(key), next: ready },
    { id: ready, kind: "wait", eventType: BASKET_EVENT, timeoutMs: 24 * 3600000, next: itemDone, expired: itemExpired },
    { id: itemDone, kind: "end", label: "This item was ordered with the basket." },
    { id: itemExpired, kind: "end", label: "This item was not ordered in time." },
    // The checkout: the customer's details, one review of every item, one order.
    ...collect(review),
    { id: review, kind: "confirm", fieldIds: reviewed, requiredFieldIds: reviewed, label: "Review every item, its options and price, the total and the delivery details before submitting this order.", yes: effect, no: declined },
    // Exactly what the review covered: the items (lines) and the customer's details.
    { id: effect, kind: "effect", tool: "order.create", toolVersion: 1, inputs: Object.fromEntries(["lines", "name", "phone", "city", "address"].map(name => [name, inputField(name)])), next: done, failed },
    { id: failed, kind: "end", label: "The order could not be submitted. Explain the verified result; do not claim it was created." },
    { id: declined, kind: "end", label: "The order request was declined. No order was submitted." },
    { id: done, kind: "end", label },
  ];
}
/** Where an item waits ready and where its checkout begins, for each end of an order flow. */
export function basketBlocks(definition: ProcessDefinition) {
  const productId = orderFields(definition.id).key("productId");
  return definition.steps.flatMap(step => {
    if (step.kind !== "condition" || step.fieldId !== productId || step.operator !== "present") return [];
    const terms = definition.steps.find(s => s.id === step.yes);
    const ready = terms?.kind === "resolve" ? definition.steps.find(s => s.id === terms.next) : undefined;
    if (ready?.kind !== "wait" || ready.eventType !== BASKET_EVENT) return [];
    // The checkout's own steps: the customer's details, then its review.
    const checkoutSteps: string[] = [];
    for (let next: string | undefined = step.no, guard = 0; next && guard < 50; guard++) {
      const at = definition.steps.find(s => s.id === next);
      if (!at || (at.kind !== "collect" && at.kind !== "confirm")) break;
      checkoutSteps.push(at.id);
      next = at.kind === "collect" ? at.next : undefined;
    }
    return [{ ready: ready.id, checkout: step.no, terms: terms!.id, checkoutSteps }];
  });
}
const orderLineInputs = new Set<string>(["productId", "productName", "unitAmount", "currency", "quantity", "options", "lines"]);
export function orderToolPolicy(): ToolPolicy {
  // The tool needs the name; the server checks the other details against the business's setting.
  const { fields, inputField } = orderFields("policy", [], undefined, OPTIONAL_CUSTOMER_FIELDS);
  return { key: "order.create", version: 1, effect: "write", approval: "required", allowed: true,
    inputs: orderInputNames.map(name => { const f = fields.find(f => f.id === inputField(name))!;
      // An order is either one product or the basket's lines; the server checks which, and every line.
      return { key: name, type: f.type, required: f.required && !orderLineInputs.has(name), ...(f.min !== undefined ? { min: f.min } : {}), ...(f.max !== undefined ? { max: f.max } : {}), ...(f.step !== undefined ? { step: f.step } : {}) }; }) };
}
