import { describe, expect, it } from "vitest";
import { compileVisualProcesses } from "./visual-definition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { initialSnapshot, type CustomerCommand as Command, type Snapshot } from "./contracts";
import { fulfillmentFields, orderFields, orderPrefix, orderToolPolicy } from "./order-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { basketReviewLines } from "./review-summary";
import { checkoutOf } from "./basket-test-support";
import { activeFulfillment, fulfillmentConfigError, fulfillmentForAgent, methodsForProducts, productMethodsError, quoteFulfillment, type FulfillmentConfig } from "@/lib/fulfillment/model";
import { validateDefinition } from "./definition";
import { buildOrderPreview } from "@/lib/orders/order-preview";

// Delivery and payment at the checkout: the method (when there is a choice), the method's own details, its zone and
// payment, then the fee the server computes. The model's reading of each message is given as the structured
// observation the server receives (which zone a place belongs to is the model's reading, checked against the options).
const cash = "aaaaaaaa-0000-4000-8000-000000000001", bank = "aaaaaaaa-0000-4000-8000-000000000002";
const courier = "bbbbbbbb-0000-4000-8000-000000000001", pickup = "bbbbbbbb-0000-4000-8000-000000000002";
const tirana = "cccccccc-0000-4000-8000-000000000001", other = "cccccccc-0000-4000-8000-000000000002";
const config: FulfillmentConfig = {
  payments: [{ id: cash, kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, isActive: true },
    { id: bank, kind: "bank_transfer", label: "Transfertë", instructions: "IBAN AL00", isActive: true }],
  methods: [
    { id: courier, kind: "courier", label: "Postë Elite", isActive: true, feeMode: "zone", flatFee: null, freeAbove: 5000, eta: "1–4 ditë", notes: null,
      customerFields: [{ key: "city", required: true }, { key: "address", required: true }, { key: "zip", required: false }],
      zones: [{ id: tirana, label: "Tiranë", fee: 200, eta: null, isFallback: false }, { id: other, label: "Të tjera", fee: 300, eta: null, isFallback: true }],
      paymentIds: [cash, bank] },
    { id: pickup, kind: "pickup", label: "Marrje në dyqan", isActive: true, feeMode: "none", flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [], zones: [], paymentIds: [cash] },
  ],
};
const graph: VisualVersion["graph"] = { version: 2, name: "Shop", flows: [{ id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }],
  nodes: [{ id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }, { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "s", source: "start", target: "done", port: "next" }, { id: "p", source: "product", target: "done", port: "next" }] };
const { key } = orderFields("order");
const ids = fulfillmentFields(orderPrefix("order"), config).ids;
const shirt = "11111111-1111-4111-8111-111111111111";

function setup(fulfillment: FulfillmentConfig | null = config, price = 2500) {
  let n = 0;
  const version = { id: "v", businessId: "b", createdAt: "today", graph, fulfillment } as VisualVersion & { fulfillment: FulfillmentConfig | null };
  const env: Environment = { mode: "test", now: 10, definitions: compileVisualProcesses(version), startableVersionIds: new Set(["v"]), tools: [orderToolPolicy()], promptTtlMs: 1000,
    id: () => `id-${++n}`,
    bindDependencies: instance => { const productId = instance.facts[key("productId")]?.value; if (typeof productId === "string") instance.productWorkflow = { productId, workflowId: null, versionId: null }; },
    serverFacts: (_d, instance) => instance.facts[key("productId")] ? { [key("productName")]: "Bluzë", [key("unitAmount")]: price, [key("currency")]: "ALL", [key("quantity")]: 1, [key("options")]: "{}" } : {} };
  const turn = (state: Snapshot, message: string, commands: Command[]) =>
    transitionCustomer(state, { id: `e-${state.revision}-${message.length}`, businessId: "b", conversationId: "c", actor: "customer", message },
      { revision: state.revision, needsClarification: false, commands }, env);
  const shown = (state: Snapshot) => recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
  const start = (message: string) => turn(initialSnapshot("b", "c", "test"), message, [{ kind: "start", definitionId: "order", versionId: "v", evidence: message,
    initialFacts: [{ fieldId: key("productId"), value: shirt, evidence: message }] }]);
  const answer = (state: Snapshot, message: string, values: Record<string, string>) => turn(shown(state), message, [{ kind: "facts", instanceId: checkoutOf(state)!.id,
    values: Object.entries(values).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) }]);
  const asked = (state: Snapshot) => checkoutOf(state)!.wait?.fieldId;
  const review = (state: Snapshot) => {
    const checkout = checkoutOf(state)!, definition = definitionFor(state, checkout, env);
    const step = definition.steps.find(s => s.id === checkout.stepId)!;
    return basketReviewLines(checkout, definition.fields, step.kind === "confirm" ? step.fieldIds : [], id => {
      const item = state.instances[id];
      return item ? { fields: definitionFor(state, item, env).fields, facts: item.facts } : undefined;
    });
  };
  const approve = (state: Snapshot) => {
    const ready = shown(state), checkout = checkoutOf(ready)!;
    return turn(ready, "Po", [{ kind: "approve", instanceId: checkout.id, waitId: checkout.wait!.id, evidence: "Po" }]);
  };
  return { env, turn, start, answer, asked, review, approve };
}
const name = { customer_name: "Ana Test", customer_phone: "+355691234567" };

describe("the customer's details are asked together", () => {
  const one = (zip: boolean): FulfillmentConfig => ({ ...config, methods: [{ ...config.methods[0], feeMode: "flat", flatFee: 200, zones: [], paymentIds: [cash],
    customerFields: config.methods[0].customerFields.filter(f => zip || f.key !== "zip") }] });
  const question = (result: { notices: { kind: string; field?: { id: string }; alsoAsk?: { id: string }[] }[] }) =>
    result.notices.filter(n => n.kind === "question").map(n => [n.field?.id, ...(n.alsoAsk ?? []).map(f => f.id)]);
  it("asks the name, phone, city and address in one question, and one answer brings the review", () => {
    const h = setup(one(false)), started = h.start("Dua një bluzë");
    expect(question(started)).toEqual([["customer_name", "customer_phone", "customer_city", "customer_address"]]);
    const { state } = h.answer(started.state, "Ana Test, +355691234567, Tiranë, Rr. Kavajës 10", { ...name, customer_city: "Tiranë", customer_address: "Rr. Kavajës 10" });
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
  });
  it("asks only for what is left after a partial answer, under a new question", () => {
    const h = setup(one(false)), started = h.start("Dua një bluzë");
    const next = h.answer(started.state, "+355691234567", { customer_phone: "+355691234567" });
    expect(question(next)).toEqual([["customer_name", "customer_city", "customer_address"]]);
    expect(checkoutOf(next.state)!.wait!.id).not.toBe(checkoutOf(started.state)!.wait!.id);
    expect(checkoutOf(next.state)!.wait!.presentedAt).toBeUndefined();
  });
  it("does not ask again an optional detail left out of a complete answer, and keeps asking it while a required one is missing", () => {
    const h = setup(one(true)), started = h.start("Dua një bluzë");
    const partial = h.answer(started.state, "Ana Test, +355691234567", name);
    expect(question(partial)).toEqual([["customer_city", "customer_address", "customer_zip"]]);
    const whole = h.answer(partial.state, "Tiranë, Rr. Kavajës 10", { customer_city: "Tiranë", customer_address: "Rr. Kavajës 10" });
    expect(checkoutOf(whole.state)!.status).toBe("waiting_approval");
    const later = h.answer(whole.state, "kodi 1001", { customer_zip: "1001" });
    expect(checkoutOf(later.state)!.facts.customer_zip?.value).toBe("1001");
    expect(checkoutOf(later.state)!.status).toBe("waiting_approval");
  });
  it("asks again a phone number that is not valid, alone, and keeps the rest", () => {
    const h = setup(one(false)), started = h.start("Dua një bluzë");
    const next = h.answer(started.state, "Ana Test, 12, Tiranë, Rr. Kavajës 10", { customer_name: "Ana Test", customer_phone: "12", customer_city: "Tiranë", customer_address: "Rr. Kavajës 10" });
    expect(question(next)).toEqual([["customer_phone"]]);
  });
  it("stops at the choice of delivery, which decides the details that follow", () => {
    expect(question(setup().start("Dua një bluzë"))).toEqual([["customer_name", "customer_phone", ids.method]]);
  });
});
describe("delivery and payment at the checkout", () => {
  it("courier to Tirana: asks the method's details, zone and payment, and reviews and submits the zone's fee in the total", () => {
    const h = setup();
    let state = h.start("Dua një bluzë").state;
    expect(h.asked(state)).toBe("customer_name");
    state = h.answer(state, "Ana Test, +355691234567", name).state;
    expect(h.asked(state)).toBe(ids.method);
    state = h.answer(state, "me postë", { [ids.method]: "Postë Elite" }).state;
    expect(h.asked(state)).toBe("customer_city");
    state = h.answer(state, "Tiranë, Rr. Kavajës 10, te Don Bosko", { customer_city: "Tiranë", customer_address: "Rr. Kavajës 10" }).state;
    // The postal code is optional for this method; the zone is the model's reading of the place, one of the configured zones.
    expect(h.asked(state)).toBe("customer_zip");
    const visible = recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
    const skipped = h.turn(visible, "s'e di", [{ kind: "skip_field", instanceId: checkoutOf(visible)!.id, waitId: checkoutOf(visible)!.wait!.id, evidence: "s'e di" }]);
    state = skipped.state;
    expect(h.asked(state)).toBe(ids.zone(config.methods[0]));
    state = h.answer(state, "Tiranë", { [ids.zone(config.methods[0])]: "Tiranë" }).state;
    expect(h.asked(state)).toBe(ids.payment(config.methods[0]));
    state = h.answer(state, "cash", { [ids.payment(config.methods[0])]: "Cash në dorëzim" }).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    expect(h.review(state).filter(l => ["delivery_fee", "basket_total"].includes(l.id))).toEqual([
      { id: "delivery_fee", field: "Delivery fee", value: "200 ALL" }, { id: "basket_total", field: "Order total", value: "2700 ALL" }]);
    const approved = h.approve(state);
    expect(approved.actions).toHaveLength(1);
    const input = approved.actions[0].input;
    expect(input).toMatchObject({ name: "Ana Test", phone: "+355691234567", city: "Tiranë", address: "Rr. Kavajës 10" });
    expect(JSON.parse(String(input.fulfillment))).toEqual({ methodId: courier, zoneId: tirana, paymentId: cash, fee: 200, fields: { city: "Tiranë", address: "Rr. Kavajës 10" } });
  });

  it("pickup asks no address; its single payment is implied and the fee is zero", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "e marr vetë në dyqan", { [ids.method]: "Marrje në dyqan" }).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    const input = h.approve(state).actions[0].input;
    expect(input.address).toBeUndefined();
    expect(JSON.parse(String(input.fulfillment))).toEqual({ methodId: pickup, zoneId: null, paymentId: cash, fee: 0, fields: {} });
  });

  it("a correction at the review takes the customer through the new method's questions and changes the fee", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "dyqan", { [ids.method]: "Marrje në dyqan" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("0 ALL");
    state = h.answer(state, "jo, ma dërgoni në Durrës", { [ids.method]: "Postë Elite", customer_city: "Durrës", customer_address: "Rr. Taulantia 3", customer_zip: "2001" }).state;
    expect(h.asked(state)).toBe(ids.zone(config.methods[0]));
    state = h.answer(state, "Durrës", { [ids.zone(config.methods[0])]: "Të tjera" }).state;
    state = h.answer(state, "transfertë", { [ids.payment(config.methods[0])]: "Transfertë" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("300 ALL");
    expect(JSON.parse(String(h.approve(state).actions[0].input.fulfillment))).toMatchObject({ zoneId: other, paymentId: bank, fee: 300, fields: { zip: "2001" } });
  });

  it("a corrected address at the review of an order without delivery keeps the checkout on the customer's details", () => {
    const h = setup(null);
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567, Tiranë, Rr. 1", { ...name, customer_city: "Tiranë", customer_address: "Rr. 1" }).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    state = h.answer(state, "adresa është Rr. 2", { customer_address: "Rr. 2" }).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    expect(h.approve(state).actions[0].input).toMatchObject({ address: "Rr. 2" });
  });

  it("delivery is free above the method's amount", () => {
    const h = setup(config, 6000);
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "postë, Tiranë, Rr. 1", { [ids.method]: "Postë Elite", customer_city: "Tiranë", customer_address: "Rr. 1", customer_zip: "1001",
      [ids.zone(config.methods[0])]: "Tiranë", [ids.payment(config.methods[0])]: "Cash në dorëzim" }).state;
    expect(h.review(state).filter(l => ["delivery_fee", "basket_total"].includes(l.id)).map(l => l.value)).toEqual(["0 ALL", "6000 ALL"]);
  });

  it("without a configuration the checkout asks the four customer details as before, with no fee", () => {
    const h = setup(null);
    const state = h.start("Dua një bluzë").state;
    const definition = definitionFor(state, checkoutOf(state)!, h.env);
    expect(definition.fulfillment).toBeUndefined();
    expect(definition.fields.some(f => f.id === ids.fee || f.id === ids.method)).toBe(false);
    expect(definition.fields.filter(f => f.subject === "customer").map(f => f.id)).toEqual(["customer_name", "customer_phone", "customer_city", "customer_address"]);
  });
});

describe("the delivery configuration", () => {
  it("computes the fee by zone, flat or none, and free above an amount", () => {
    const [byZone, none] = config.methods;
    expect(quoteFulfillment(byZone, tirana, 1000)).toBe(200);
    expect(quoteFulfillment(byZone, other, 1000)).toBe(300);
    expect(quoteFulfillment(byZone, null, 1000)).toBeNull();
    expect(quoteFulfillment(byZone, tirana, 5000)).toBe(0);
    expect(quoteFulfillment(none, null, 1000)).toBe(0);
    expect(quoteFulfillment({ ...none, feeMode: "flat", flatFee: 150 }, null, 1000)).toBe(150);
  });
  // What the agent may say, field by field: configured, not configured, or turned off by the owner.
  it("tells the agent which parts are configured, which are left to the business's other sources, and which the owner turned off", () => {
    expect(fulfillmentForAgent(config)).not.toHaveProperty("turnedOff");
    expect(fulfillmentForAgent(config)?.payments).toEqual([expect.objectContaining({ label: "Cash në dorëzim" }), expect.objectContaining({ label: "Transfertë", instructions: "IBAN AL00" })]);
    // No payment configured (barriera, 2026-12-12): another source of the business may say how one pays.
    const noPayments = { ...config, payments: [], methods: config.methods.map(m => ({ ...m, paymentIds: [] })) };
    expect(fulfillmentForAgent(noPayments)).toMatchObject({ payments: null });
    expect(fulfillmentForAgent(noPayments)).not.toHaveProperty("turnedOff");
    // Turned off: never offered, and listed so no other source can offer it.
    const bankOff = { ...config, payments: config.payments.map(p => p.id === bank ? { ...p, isActive: false } : p) };
    expect(fulfillmentForAgent(bankOff)).toMatchObject({ payments: [expect.objectContaining({ label: "Cash në dorëzim" })], turnedOff: { payments: ["Transfertë"] } });
    expect(fulfillmentForAgent(bankOff)?.methods[0].payments).toEqual(["Cash në dorëzim"]);
    const allOff = { ...config, payments: config.payments.map(p => ({ ...p, isActive: false })) };
    expect(fulfillmentForAgent(allOff)).toMatchObject({ payments: null, turnedOff: { payments: ["Cash në dorëzim", "Transfertë"] } });
    // Delivery turned off entirely is a configuration, not an absence.
    const noDelivery = { ...config, methods: config.methods.map(m => ({ ...m, isActive: false })) };
    expect(fulfillmentForAgent(noDelivery)).toEqual({ methods: [], payments: null, turnedOff: { methods: ["Postë Elite", "Marrje në dyqan"] } });
    expect(fulfillmentForAgent(null)).toBeNull();
    expect(fulfillmentForAgent({ payments: [], methods: [] })).toBeNull();
  });
  it("a euro order uses the owner's euro fee, never a conversion, and gets none where there is no euro fee", () => {
    const [byZone, none] = config.methods;
    const euro = { ...byZone, otherFees: { EUR: { freeAbove: 50 } }, zones: byZone.zones.map(z => z.id === tirana ? { ...z, otherFees: { EUR: 2 } } : z) };
    expect(quoteFulfillment(euro, tirana, 20, "EUR")).toBe(2);
    expect(quoteFulfillment(euro, tirana, 60, "EUR")).toBe(0);
    expect(quoteFulfillment(euro, other, 20, "EUR")).toBeNull();
    expect(quoteFulfillment(euro, tirana, 1000, "ALL")).toBe(200);
    expect(quoteFulfillment(byZone, tirana, 20, "EUR")).toBeNull();
    expect(quoteFulfillment(none, null, 20, "EUR")).toBe(0);
    const flat = { ...none, feeMode: "flat" as const, flatFee: 300, otherFees: { EUR: { flatFee: 3 } } };
    expect(quoteFulfillment(flat, null, 20, "EUR")).toBe(3);
    expect(quoteFulfillment(flat, null, 20, "USD")).toBeNull();
    // The agent reads each currency's own fees, never one computed from lek.
    expect(fulfillmentForAgent({ ...config, methods: [euro, none] })?.methods[0]).toMatchObject({ feeCurrency: "ALL",
      feesInOtherCurrencies: { EUR: { fee: null, freeAbove: 50, zones: [{ label: "Tiranë", fee: 2 }, { label: "Të tjera", fee: null }] } } });
    expect(fulfillmentConfigError({ ...config, methods: [euro, none] })).toBeNull();
    expect(fulfillmentConfigError({ ...config, methods: [{ ...flat, otherFees: { eur: { flatFee: 3 } } }] })).toBe("invalid_fee");
    expect(fulfillmentConfigError({ ...config, methods: [{ ...flat, otherFees: { EUR: { flatFee: -3 } } }] })).toBe("invalid_fee");
  });
  it("offers only active methods and payments", () => {
    const active = activeFulfillment({ payments: config.payments.map(p => p.id === bank ? { ...p, isActive: false } : p),
      methods: config.methods.map(m => m.id === pickup ? { ...m, isActive: false } : m) });
    expect(active?.methods.map(m => m.id)).toEqual([courier]);
    expect(active?.methods[0].paymentIds).toEqual([cash]);
    expect(activeFulfillment({ payments: [], methods: config.methods.map(m => ({ ...m, isActive: false })) })).toBeNull();
  });
  it("refuses what the database would refuse", () => {
    expect(fulfillmentConfigError(config)).toBeNull();
    expect(fulfillmentConfigError({ ...config, methods: [{ ...config.methods[0], zones: [] }] })).toBe("fulfillment_zones_required");
    expect(fulfillmentConfigError({ ...config, methods: [config.methods[0], { ...config.methods[1], label: " postë elite " }] })).toBe("duplicate_label");
    expect(fulfillmentConfigError({ ...config, methods: [{ ...config.methods[0], paymentIds: ["dddddddd-0000-4000-8000-000000000009"] }] })).toBe("invalid_payment_method");
    expect(fulfillmentConfigError({ ...config, methods: [{ ...config.methods[0], customerFields: [{ key: "vat" as never, required: true }] }] })).toBe("invalid_fulfillment_field");
    expect(fulfillmentConfigError({ ...config, methods: [{ ...config.methods[0], zones: config.methods[0].zones.map(z => ({ ...z, isFallback: true })) }] })).toBe("invalid_zone");
    expect(fulfillmentConfigError({ ...config, methods: [{ ...config.methods[1], feeMode: "flat", flatFee: -1 }] })).toBe("invalid_fee");
  });
});

// A product limited to some methods (products.fulfillment_method_ids): the checkout offers a basket only what all of
// its items allow, and an item that would leave nothing in common, or excludes the chosen method, stays out.
describe("delivery methods by product", () => {
  const book = "22222222-2222-4222-8222-222222222222", sofa = "33333333-3333-4333-8333-333333333333";
  const limited: FulfillmentConfig = { ...config, productMethods: { [book]: [pickup], [sofa]: [courier] } };
  const add = (h: ReturnType<typeof setup>, state: Snapshot, message: string, productId: string) =>
    h.turn(state, message, [{ kind: "start", definitionId: "order", versionId: "v", evidence: message, initialFacts: [{ fieldId: key("productId"), value: productId, evidence: message }] }]);
  const startWith = (h: ReturnType<typeof setup>, productId: string) => add(h, initialSnapshot("b", "c", "test"), "Dua këtë", productId);

  it("a product with one allowed method skips the method question and orders with that method", () => {
    const h = setup(limited);
    const state = h.answer(startWith(h, book).state, "Ana, +355691234567", name).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    expect(JSON.parse(String(h.approve(state).actions[0].input.fulfillment))).toEqual({ methodId: pickup, zoneId: null, paymentId: cash, fee: 0, fields: {} });
  });

  it("a product without a limit keeps every method; with a limited one in the basket only the common one is left", () => {
    const h = setup(limited);
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    expect(h.asked(state)).toBe(ids.method);
    state = add(h, state, "dhe librin", book).state;
    const checkout = checkoutOf(state)!;
    const definition = definitionFor(state, checkout, h.env);
    expect(() => validateDefinition(definition)).not.toThrow();
    expect(definition.fields.find(f => f.id === ids.method)?.options).toEqual(["Marrje në dyqan"]);
    expect(checkout.status).toBe("waiting_approval");
    expect(JSON.parse(String(h.approve(state).actions[0].input.fulfillment))).toMatchObject({ methodId: pickup, fee: 0 });
  });

  it("an item that cannot go with the others is not added, and the customer is told why", () => {
    const h = setup(limited);
    const first = startWith(h, sofa).state;
    const added = add(h, first, "edhe librin", book);
    expect(added.notices).toContainEqual(expect.objectContaining({ kind: "blocked", reason: "fulfillment_not_shared" }));
    let state = h.answer(added.state, "Ana, +355691234567", name).state;
    expect(h.asked(state)).toBe("customer_city");
    state = h.answer(state, "Tiranë, Rr. 1", { customer_city: "Tiranë", customer_address: "Rr. 1" }).state;
    const visible = recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
    state = h.turn(visible, "jo", [{ kind: "skip_field", instanceId: checkoutOf(visible)!.id, waitId: checkoutOf(visible)!.wait!.id, evidence: "jo" }]).state;
    state = h.answer(state, "Tiranë", { [ids.zone(config.methods[0])]: "Tiranë" }).state;
    state = h.answer(state, "cash", { [ids.payment(config.methods[0])]: "Cash në dorëzim" }).state;
    const order = h.approve(state).actions[0];
    expect(JSON.parse(String(order.input.lines)).map((l: { productId: string }) => l.productId)).toEqual([sofa]);
  });

  it("an item that excludes the method the customer already chose is not added", () => {
    const h = setup(limited);
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "me postë", { [ids.method]: "Postë Elite" }).state;
    const added = add(h, state, "edhe librin", book);
    expect(added.notices).toContainEqual(expect.objectContaining({ kind: "blocked", reason: "fulfillment_not_shared" }));
    expect(definitionFor(added.state, checkoutOf(added.state)!, h.env).fields.find(f => f.id === ids.method)?.options).toEqual(["Postë Elite", "Marrje në dyqan"]);
  });

  it("a product whose methods are all switched off cannot be ordered", () => {
    const h = setup({ ...config, productMethods: { [book]: [] } });
    expect(startWith(h, book).notices).toContainEqual(expect.objectContaining({ kind: "blocked", reason: "fulfillment_unavailable" }));
  });

  it("finds the common methods, checks a product's limit, and tells the agent the limits of the products in context", () => {
    expect(methodsForProducts(limited, [shirt]).map(m => m.id)).toEqual([courier, pickup]);
    expect(methodsForProducts(limited, [shirt, book]).map(m => m.id)).toEqual([pickup]);
    expect(methodsForProducts(limited, [book, sofa])).toEqual([]);
    expect(productMethodsError(null, config.methods)).toBeNull();
    expect(productMethodsError([pickup], config.methods)).toBeNull();
    expect(productMethodsError([], config.methods)).toBe("product_methods_required");
    expect(productMethodsError(["dddddddd-0000-4000-8000-000000000009"], config.methods)).toBe("invalid_product_methods");
    expect(fulfillmentForAgent(limited, [shirt, book])?.productLimits).toEqual([{ productId: book, methods: ["Marrje në dyqan"] }]);
    expect(fulfillmentForAgent(limited, [shirt])?.productLimits).toBeUndefined();
  });
});

describe("the owner's order preview with delivery and payment", () => {
  const data = { variants: [], lists: {}, attributes: {}, priceUnit: null, spec: null, fields: [] };
  const courierMethod = config.methods[0];
  it("asks what the checkout asks: the method, then each method's own details, zone and payment", () => {
    const preview = buildOrderPreview(data, [], { fulfillment: config, productId: shirt });
    expect(preview.asked.map(a => [a.id, a.kind, a.methods ?? null])).toEqual([
      ["customer_name", "customer", null], ["customer_phone", "customer", null],
      [ids.method, "delivery", null],
      ["customer_city", "customer", ["Postë Elite"]], ["customer_address", "customer", ["Postë Elite"]], ["customer_zip", "customer", ["Postë Elite"]],
      [ids.zone(courierMethod), "delivery", ["Postë Elite"]], [ids.payment(courierMethod), "delivery", ["Postë Elite"]],
    ]);
    expect(preview.asked.find(a => a.id === ids.method)?.options).toEqual(["Postë Elite", "Marrje në dyqan"]);
    expect(preview.automatic).toContain("fee");
    expect(preview.signature).not.toBe(buildOrderPreview(data).signature);
  });
  it("a product limited to one method: only that method's questions, and no method question", () => {
    const limited = { ...config, productMethods: { [shirt]: [pickup] } };
    const preview = buildOrderPreview(data, [], { fulfillment: limited, productId: shirt });
    expect(preview.asked.map(a => a.id)).toEqual(["customer_name", "customer_phone"]);
    expect(preview.automatic).not.toContain("fee");
  });
  it("one method for the business: its details are asked with no note of which method", () => {
    const one = { ...config, methods: [courierMethod] };
    const preview = buildOrderPreview(data, [], { fulfillment: one, productId: shirt });
    expect(preview.asked.map(a => [a.id, a.methods ?? null])).toEqual([["customer_name", null], ["customer_phone", null],
      ["customer_city", null], ["customer_address", null], ["customer_zip", null], [ids.zone(courierMethod), null], [ids.payment(courierMethod), null]]);
  });
});
