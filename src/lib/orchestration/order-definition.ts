import { FulfillmentQuoteRequired, TransitionError, type Field, type FulfillmentQuoteRequest, type ProcessDefinition, type Step, type ToolPolicy } from "./contracts";
import { digest } from "./definition";
import { locationZone, methodsForProducts, quoteFulfillment, WEBSITE_FEE, type DeliveryFieldKey, type FulfillmentConfig, type FulfillmentMethod } from "@/lib/fulfillment/model";
import { placeById, placeLabel } from "@/lib/places";
/** Bounds of an order quantity; the database checks the same (order_unit_quantity_ok). A product
 * without a price unit is sold as whole articles; one priced per unit (m³, m…) takes up to three decimals. */
export const orderQuantityBounds = { min: 0.001, max: 100000, step: 0.001 } as const;
export const articleQuantityBounds = { min: 1, max: 999, step: 1 } as const;
export const orderInputNames = ["productId", "productName", "unitAmount", "currency", "quantity", "options", "lines", "name", "phone", "city", "address", "fulfillment"] as const;
/** At most this many items in one order; the database checks the same (submit_process_order). */
export const MAX_BASKET_LINES = 10;
/** The wait of an item that is ready for the basket's single review and order. */
export const BASKET_EVENT = "order_checkout";
/** Customer details a business may make optional; the name is always asked. */
export const OPTIONAL_CUSTOMER_FIELDS = ["phone", "city", "address"] as const;
/** The subject of an order flow's own fields (`${prefix}_productId`…). */
export const orderPrefix = (flowId: string) => `order_${digest(flowId).slice(0, 16)}`;
const deliveryLabels: Record<DeliveryFieldKey, string> = { city: "City", address: "Address", zip: "Postal code", floor: "Floor / apartment",
  landmark: "Landmark near the address", email: "Email", note: "Delivery note", country: "Country" };
/** The checkout questions of the business's delivery and payment (an active configuration), keyed by method. */
export function fulfillmentFields(prefix: string, config: FulfillmentConfig) {
  const m8 = (method: FulfillmentMethod) => digest(method.id).slice(0, 8);
  const ids = {
    method: "customer_fulfillment_method",
    zone: (method: FulfillmentMethod) => `customer_zone_${m8(method)}`,
    payment: (method: FulfillmentMethod) => `customer_payment_${m8(method)}`,
    fee: `${prefix}_fulfillmentFee`, snapshot: `${prefix}_fulfillment`,
  };
  const payments = (method: FulfillmentMethod) => method.paymentIds.map(id => config.payments.find(p => p.id === id)!).filter(Boolean);
  // A fee by destination needs the customer's place from the list: the city is then a place (the reading finds it in
  // what the customer wrote, a village or neighbourhood included), never a zone the customer picks.
  const located = config.methods.some(m => m.feeMode === "location");
  const delivery = [...new Set(config.methods.flatMap(m => m.customerFields.map(f => f.key)))].map((name): Field => ({
    id: `customer_${name}`, subject: "customer", label: name === "city" && located ? "City or village (the place the parcel goes to)" : deliveryLabels[name],
    type: name === "email" ? "email" : name === "city" && located ? "place" : "text",
    // Required when a method that asks it requires it; the database checks each method's own rule.
    required: config.methods.some(m => m.customerFields.some(f => f.key === name && f.required)), max: 500 }));
  const fields: Field[] = [
    ...(config.methods.length > 1 ? [{ id: ids.method, subject: "customer", label: "Delivery method", type: "choice", required: true, options: config.methods.map(m => m.label) } as Field] : []),
    ...config.methods.filter(m => m.feeMode === "zone").map(m => {
      const other = m.zones.find(z => z.isFallback)?.label;
      return { id: ids.zone(m), subject: "customer", label: `Delivery zone (${m.label})`, type: "choice", required: true,
        options: m.zones.map(z => z.label), ...(other ? { otherOption: other } : {}) } as Field;
    }),
    ...config.methods.filter(m => payments(m).length > 1).map(m => ({ id: ids.payment(m), subject: "customer", label: `Payment (${m.label})`, type: "choice", required: true,
      options: payments(m).map(p => p.label) }) as Field),
    ...delivery,
    { id: ids.fee, subject: prefix, label: "Delivery fee", type: "number", source: "server", required: true, min: 0 },
    { id: ids.snapshot, subject: prefix, label: "Delivery and payment as submitted", type: "text", source: "server", required: true, max: 20000 },
  ];
  return { ids, fields, payments };
}
/**
 * `optional`: the business's optional customer details (businesses.optional_customer_fields); an authored field keeps its own setting.
 * `fulfillment`: the business's active delivery and payment; the checkout then asks the name and phone, and the
 * delivery details belong to the chosen method.
 */
export function orderFields(flowId: string, authored: Field[] = [], profileFields?: string[], optional: readonly string[] = [], fulfillment?: FulfillmentConfig | null) {
  const prefix = orderPrefix(flowId);
  const key = (name: string) => `${prefix}_${name}`;
  const withDelivery = !profileFields && fulfillment ? fulfillmentFields(prefix, fulfillment) : null;
  const customerKeys = profileFields ?? (withDelivery ? ["name", "phone"] : ["name", "phone", "city", "address"]);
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
    ...(withDelivery ? withDelivery.fields.filter(f => !authored.some(a => a.id === f.id) || f.source === "server") : []),
  ];
  const inputField = (name: string) => ["name", "phone", "city", "address"].includes(name) ? `customer_${name}` : key(name);
  return { key, fields, customer, inputField, delivery: withDelivery };
}
/**
 * The end of an order flow. An item (an instance with a product) refreshes its terms and waits, ready, in the
 * conversation's basket. The basket's checkout (an instance of the same flow without a product, started by the
 * server) collects the customer's details, reviews every ready item at once and creates one order with them all.
 * A collection-only flow keeps a single review of its one request.
 */
export function finishOrder(flowId: string, terminal: string, label: string, fields: Field[], collectionOnly = false, profileFields?: string[], fulfillment?: FulfillmentConfig | null): Step[] {
  const { key, customer, inputField, delivery } = orderFields(flowId, fields, collectionOnly ? profileFields ?? [] : undefined, [], collectionOnly ? null : fulfillment);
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
  // Delivery and payment: the method (when there is a choice), its own details, zone and payment, then the fee.
  const fulfillmentSteps: Step[] = [];
  let afterCustomer = review;
  const shown = delivery ? delivery.fields.filter(f => fields.some(own => own.id === f.id)) : [];
  if (delivery && fulfillment) {
    const quote = id("quote"), methods = fulfillment.methods;
    const branch = (method: FulfillmentMethod) => {
      const asks = [...method.customerFields.map(f => `customer_${f.key}`), ...(method.feeMode === "zone" ? [delivery.ids.zone(method)] : []),
        ...(delivery.payments(method).length > 1 ? [delivery.ids.payment(method)] : [])];
      const stepId = (n: number) => id(`${digest(method.id).slice(0, 8)}_${n}`);
      asks.forEach((fieldId, n) => {
        const field = delivery.fields.find(f => f.id === fieldId)!;
        fulfillmentSteps.push({ id: stepId(n), kind: "collect", fieldId, next: n + 1 < asks.length ? stepId(n + 1) : quote,
          prompt: field.type === "choice" ? `${field.label}? Options: ${field.options!.join(", ")}` : field.label });
      });
      return asks.length ? stepId(0) : quote;
    };
    if (methods.length === 1) afterCustomer = branch(methods[0]);
    else {
      // The customer's answer is one of the method labels (a choice); each label leads to its own questions.
      afterCustomer = id("method");
      const starts = methods.map(branch);
      fulfillmentSteps.push({ id: afterCustomer, kind: "collect", fieldId: delivery.ids.method, next: id("route_0"),
        prompt: `How will the customer receive the order? Options: ${methods.map(m => m.label).join(", ")}` });
      methods.slice(0, -1).forEach((method, i) => fulfillmentSteps.push({ id: id(`route_${i}`), kind: "condition", fieldId: delivery.ids.method, operator: "equals",
        value: method.label, yes: starts[i], no: i + 2 < methods.length ? id(`route_${i + 1}`) : starts[methods.length - 1] }));
    }
    fulfillmentSteps.push({ id: quote, kind: "resolve", fieldIds: [delivery.ids.fee, delivery.ids.snapshot], next: review });
  }
  const collectCustomer = customer.map((f, i): Step => ({ id: id(`collect_${i}`), kind: "collect", fieldId: f.id, prompt: f.label, next: i + 1 < customer.length ? id(`collect_${i + 1}`) : afterCustomer }));
  const reviewed = [key("lines"), ...customer.map(f => f.id), ...shown.map(f => f.id)];
  const required = [key("lines"), ...customer.map(f => f.id), ...(delivery ? [delivery.ids.fee, delivery.ids.snapshot] : [])];
  const inputs = Object.fromEntries([...["lines", "name", "phone", "city", "address"].filter(name => name === "lines" || [...customer, ...shown].some(f => f.id === inputField(name)))
    .map(name => [name, inputField(name)]), ...(delivery ? [["fulfillment", delivery.ids.snapshot]] : [])]);
  return [
    { id: terminal, kind: "condition", fieldId: key("productId"), operator: "present", yes: terms, no: customer.length ? id("collect_0") : afterCustomer },
    // The item: its current terms, then ready in the basket until the checkout's order includes it.
    { id: terms, kind: "resolve", fieldIds: ["productName", "unitAmount", "currency", "quantity", "options"].map(key), next: ready },
    { id: ready, kind: "wait", eventType: BASKET_EVENT, timeoutMs: 24 * 3600000, next: itemDone, expired: itemExpired },
    { id: itemDone, kind: "end", label: "This item was ordered with the basket." },
    { id: itemExpired, kind: "end", label: "This item was not ordered in time." },
    // The checkout: the customer's details, delivery and payment, one review of every item, one order.
    ...collectCustomer,
    ...fulfillmentSteps,
    { id: review, kind: "confirm", fieldIds: reviewed, requiredFieldIds: required, label: delivery
      ? "Review every item, its options and price, the delivery method, its fee and the total, the delivery details and the payment before submitting this order."
      : "Review every item, its options and price, the total and the delivery details before submitting this order.", yes: effect, no: declined },
    // Exactly what the review covered: the items (lines), the customer's details and the delivery and payment.
    { id: effect, kind: "effect", tool: "order.create", toolVersion: 1, inputs, next: done, failed },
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
    // The checkout's own steps: the customer's details, delivery and payment (with their branches), then its review.
    const checkoutSteps: string[] = [];
    const visit = (next: string) => {
      const at = definition.steps.find(s => s.id === next);
      if (!at || checkoutSteps.includes(at.id) || checkoutSteps.length >= 60 || !["collect", "condition", "resolve", "confirm"].includes(at.kind)) return;
      checkoutSteps.push(at.id);
      if (at.kind === "collect" || at.kind === "resolve") visit(at.next);
      else if (at.kind === "condition") { visit(at.yes); visit(at.no); }
    };
    visit(step.no);
    return [{ ready: ready.id, checkout: step.no, terms: terms!.id, checkoutSteps }];
  });
}
const orderLineInputs = new Set<string>(["productId", "productName", "unitAmount", "currency", "quantity", "options", "lines"]);
export function orderToolPolicy(): ToolPolicy {
  // The tool needs the name; the server checks the other details against the business's setting.
  const { fields, inputField } = orderFields("policy", [], undefined, OPTIONAL_CUSTOMER_FIELDS);
  return { key: "order.create", version: 1, effect: "write", approval: "required", allowed: true,
    inputs: orderInputNames.map(name => { if (name === "fulfillment") return { key: name, type: "text" as const, required: false, max: 20000 };
      const f = fields.find(f => f.id === inputField(name))!;
      // An order is either one product or the basket's lines; the server checks which, and every line.
      return { key: name, type: f.type, required: f.required && !orderLineInputs.has(name), ...(f.min !== undefined ? { min: f.min } : {}), ...(f.max !== undefined ? { max: f.max } : {}), ...(f.step !== undefined ? { step: f.step } : {}) }; }) };
}
/**
 * The checkout's delivery fee and the delivery and payment it submits, from the customer's answers and the basket's
 * lines (the same rule as the database's order_fulfillment). Undefined until the method and its zone and payment are known.
 */
export function checkoutFulfillment(definition: ProcessDefinition, facts: Record<string, { value: unknown } | undefined>, lines: string,
  quotes?: Readonly<Record<string, number>>): { fee: number; snapshot: string } | undefined {
  const config = definition.fulfillment;
  if (!config) return;
  const { ids, payments } = fulfillmentFields(orderPrefix(definition.id), config);
  const method = config.methods.length === 1 ? config.methods[0] : config.methods.find(m => m.label === facts[ids.method]?.value);
  if (!method) return;
  // A fee by destination: the zone of the customer's place, counted from the business's city (no zone: not delivered there).
  const place = method.feeMode === "location" ? placeById(facts.customer_city?.value) : null;
  if (method.feeMode === "location" && !place) return;
  const zone = method.feeMode === "zone" ? method.zones.find(z => z.label === facts[ids.zone(method)]?.value)
    : method.feeMode === "location" ? locationZone(method, config.origin, place!.id) ?? undefined : undefined;
  if (method.feeMode === "location" && !zone) throw new TransitionError("delivery_place_not_served");
  if (method.feeMode === "zone" && !zone) return;
  const allowed = payments(method);
  const payment = allowed.length === 1 ? allowed[0] : allowed.find(p => p.label === facts[ids.payment(method)]?.value);
  if (allowed.length && !payment) return;
  let items = 0, parsed: { productId?: unknown; unitAmount?: unknown; quantity?: unknown; currency?: unknown }[];
  try {
    parsed = JSON.parse(lines);
    for (const line of parsed)
      if (typeof line.unitAmount === "number") items += line.unitAmount * (typeof line.quantity === "number" ? line.quantity : 1);
  } catch { return; }
  const fields = Object.fromEntries(method.customerFields.flatMap(f => {
    const value = facts[`customer_${f.key}`]?.value;
    // The place reads by its name in the order ("Kashar, Tiranë"); the snapshot keeps the place itself below.
    if (f.key === "city" && place) return [[f.key, placeLabel(place)]];
    return typeof value === "string" && value.trim() ? [[f.key, value.trim()]] : [];
  })) as Record<string, string>;
  let fee: number | null;
  if (method.feeMode === WEBSITE_FEE) {
    // The website computes its own fee: the turn asks it for this exact request, and only its answer is used.
    if (!method.externalId || payment && !payment.externalId) return;
    if (parsed.some(l => typeof l.productId !== "string" || typeof l.unitAmount !== "number")) return;
    const request: FulfillmentQuoteRequest = { methodId: method.externalId, kind: method.kind, label: method.label, paymentId: payment?.externalId ?? null, fields,
      currency: parsed.map(l => l.currency).find((c): c is string => typeof c === "string") ?? null,
      lines: parsed.map(l => ({ productId: l.productId as string, quantity: typeof l.quantity === "number" ? l.quantity : 1, unitAmount: l.unitAmount as number })) };
    const key = digest(request);
    if (quotes?.[key] === undefined) throw new FulfillmentQuoteRequired(key, request);
    fee = quotes[key];
  } else {
    // The basket's currency (one per order): a method without a fee in it gives none, and the order waits for staff.
    const currency = parsed.map(l => l.currency).find((c): c is string => typeof c === "string") ?? null;
    fee = quoteFulfillment(method, zone?.id ?? null, Math.round(items * 100) / 100, currency);
  }
  if (fee === null) return;
  return { fee, snapshot: JSON.stringify({ methodId: method.id, zoneId: zone?.id ?? null, paymentId: payment?.id ?? null, fee, fields,
    ...(place ? { place: { id: place.id, name: place.name, municipality: place.municipality, country: place.country } } : {}) }) };
}

/**
 * Whether the business delivers to this place with a method the customer can still use: false only when each such
 * method (the chosen one, or every one before the choice) charges by destination and has no fee for the place's area.
 */
export function placeServed(definition: ProcessDefinition, facts: Record<string, { value: unknown } | undefined>, placeId: string): boolean {
  const config = definition.fulfillment;
  if (!config) return true;
  const { ids } = fulfillmentFields(orderPrefix(definition.id), config);
  const chosen = config.methods.length === 1 ? config.methods[0] : config.methods.find(m => m.label === facts[ids.method]?.value);
  return (chosen ? [chosen] : config.methods).some(m => m.feeMode !== "location" || locationZone(m, config.origin, placeId) !== null);
}

/** The field that holds the customer's delivery method, when the business has more than one. */
export const FULFILLMENT_METHOD_FIELD = "customer_fulfillment_method";
/**
 * The checkout of a basket whose products allow only some of the business's methods (products.fulfillment_method_ids):
 * the method question offers only those, its routing chooses among them, and with one left it is not asked at all
 * (unless the checkout already waits at it: `atStep`);
 * the fee and the submitted delivery come from that method (checkoutFulfillment reads `fulfillment`). Step ids stay
 * as built, so a checkout in progress keeps its place. A basket with no common method is kept out by the runtime
 * (an item that would leave none is not added); here it leaves the checkout as built.
 */
export function restrictCheckout(definition: ProcessDefinition, productIds: readonly string[], atStep?: string): ProcessDefinition {
  const config = definition.fulfillment;
  if (!config?.productMethods || config.methods.length < 2) return definition;
  const allowed = methodsForProducts(config, productIds);
  if (!allowed.length || allowed.length === config.methods.length) return definition;
  const methodStep = definition.steps.find(s => s.kind === "collect" && s.fieldId === FULFILLMENT_METHOD_FIELD);
  if (methodStep?.kind !== "collect") return definition;
  // Where each method's own questions begin: follow the routing as built with that method's label.
  const startOf = (label: string) => {
    let at = definition.steps.find(s => s.id === methodStep.next);
    for (let hops = 0; at?.kind === "condition" && at.fieldId === FULFILLMENT_METHOD_FIELD && hops < 12; hops++)
      at = definition.steps.find(s => s.id === (at!.kind === "condition" && at!.value === label ? at!.yes : at!.kind === "condition" ? at!.no : ""));
    return at?.id;
  };
  const starts = allowed.map(m => startOf(m.label));
  if (starts.some(id => !id)) return definition;
  // The questions of a method this basket cannot use: its own steps, from its start until they join the others.
  const kept = new Set(starts as string[]);
  const own = new Set<string>();
  for (const method of config.methods) {
    if (allowed.includes(method)) continue;
    let at = definition.steps.find(s => s.id === startOf(method.label));
    while (at?.kind === "collect" && !kept.has(at.id) && !own.has(at.id)) { own.add(at.id); at = definition.steps.find(s => s.id === (at as { next: string }).next); }
  }
  const composed = structuredClone(definition);
  composed.steps = composed.steps.filter(s => !own.has(s.id));
  composed.fulfillment = { ...config, methods: allowed };
  const labels = allowed.map(m => m.label);
  composed.fields = composed.fields.map(f => f.id === FULFILLMENT_METHOD_FIELD ? { ...f, options: labels } : f);
  const routes = composed.steps.filter(s => s.kind === "condition" && s.fieldId === FULFILLMENT_METHOD_FIELD && s.operator === "equals");
  composed.steps = composed.steps.map(step => {
    if (step.id === methodStep.id) {
      // One method left: nothing to ask; the step only passes on to its questions (kept when the checkout waits there).
      if (allowed.length === 1 && atStep !== methodStep.id)
        return { id: step.id, kind: "condition", fieldId: FULFILLMENT_METHOD_FIELD, operator: "present", yes: methodStep.next, no: starts[0]! } as Step;
      return { ...step, prompt: `How will the customer receive the order? Options: ${labels.join(", ")}` } as Step;
    }
    const route = routes.findIndex(r => r.id === step.id);
    if (route < 0 || step.kind !== "condition") return step;
    // The routing over the allowed methods only; routes left over lead, in a chain, to the last allowed method.
    const i = Math.min(route, allowed.length - 1);
    return { ...step, value: labels[i], yes: starts[i]!, no: route + 1 < routes.length ? routes[route + 1].id : starts[allowed.length - 1]! };
  });
  return composed;
}
