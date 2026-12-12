import { describe, expect, it } from "vitest";
import { expectLeftOut } from "./left-out-test-support";
import { compileVisualProcesses } from "./visual-definition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { initialSnapshot, type CustomerCommand as Command, type Snapshot } from "./contracts";
import { fulfillmentFields, orderFields, orderPrefix, orderToolPolicy } from "./order-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { basketReviewLines } from "./review-summary";
import { checkoutOf } from "./basket-test-support";
import { observationContext } from "./observation";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";

// A fee by destination: the customer gives their city or village (the model's reading returns a place id from the
// list, given here as the structured observation the server receives); the server finds the area from the business's
// city and never asks the customer for a zone.
const cash = "aaaaaaaa-0000-4000-8000-000000000001", courier = "bbbbbbbb-0000-4000-8000-000000000001", pickup = "bbbbbbbb-0000-4000-8000-000000000002";
const local = "cccccccc-0000-4000-8000-000000000001", domestic = "cccccccc-0000-4000-8000-000000000002", kosovo = "cccccccc-0000-4000-8000-000000000003";
const elite = { id: courier, kind: "courier", label: "Postë Elite", isActive: true, feeMode: "location", flatFee: null, freeAbove: null, eta: "1–3 ditë", notes: null,
  customerFields: [{ key: "city", required: true }, { key: "address", required: true }],
  zones: [{ id: local, label: "Brenda qytetit", fee: 200, eta: null, isFallback: false, area: "local" },
    { id: domestic, label: "Qytete të tjera", fee: 300, eta: null, isFallback: false, area: "domestic" },
    { id: kosovo, label: "Kosovë", fee: 700, eta: "3–5 ditë", isFallback: false, area: "XK" }],
  paymentIds: [cash] } satisfies FulfillmentConfig["methods"][number];
const config: FulfillmentConfig = { origin: "AL/tirane/tirane", payments: [{ id: cash, kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, isActive: true }], methods: [elite] };
const graph: VisualVersion["graph"] = { version: 2, name: "Shop", flows: [{ id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }],
  nodes: [{ id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }, { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "s", source: "start", target: "done", port: "next" }, { id: "p", source: "product", target: "done", port: "next" }] };
const { key } = orderFields("order");
const shirt = "11111111-1111-4111-8111-111111111111";
const name = { customer_name: "Ana Test", customer_phone: "+355691234567" };

function setup(fulfillment: FulfillmentConfig = config) {
  let n = 0;
  const version = { id: "v", businessId: "b", createdAt: "today", graph, fulfillment } as VisualVersion & { fulfillment: FulfillmentConfig };
  const env: Environment = { mode: "test", now: 10, definitions: compileVisualProcesses(version), startableVersionIds: new Set(["v"]), tools: [orderToolPolicy()], promptTtlMs: 1000,
    id: () => `id-${++n}`,
    bindDependencies: instance => { const productId = instance.facts[key("productId")]?.value; if (typeof productId === "string") instance.productWorkflow = { productId, workflowId: null, versionId: null }; },
    serverFacts: (_d, instance) => instance.facts[key("productId")] ? { [key("productName")]: "Bluzë", [key("unitAmount")]: 2500, [key("currency")]: "ALL", [key("quantity")]: 1, [key("options")]: "{}" } : {} };
  const turn = (state: Snapshot, message: string, commands: Command[]) =>
    transitionCustomer(state, { id: `e-${state.revision}-${message.length}`, businessId: "b", conversationId: "c", actor: "customer", message },
      { revision: state.revision, needsClarification: false, commands }, env);
  const shown = (state: Snapshot) => recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
  const start = (message: string) => turn(initialSnapshot("b", "c", "test"), message, [{ kind: "start", definitionId: "order", versionId: "v", evidence: message,
    initialFacts: [{ fieldId: key("productId"), value: shirt, evidence: message }] }]);
  const answer = (state: Snapshot, message: string, values: Record<string, string>) => turn(shown(state), message, [{ kind: "facts", instanceId: checkoutOf(state)!.id,
    values: Object.entries(values).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) }]);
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
  return { env, turn, start, answer, review, approve };
}

describe("delivery fee by destination", () => {
  it("asks the city as a place, never a zone, and the reading gets the place list", () => {
    const h = setup();
    const fields = fulfillmentFields(orderPrefix("order"), config).fields;
    expect(fields.find(f => f.id === "customer_city")?.type).toBe("place");
    expect(fields.some(f => f.id.startsWith("customer_zone_"))).toBe(false);
    const state = h.answer(h.start("Dua një bluzë").state, "Ana Test, +355691234567", name).state;
    expect(checkoutOf(state)!.wait?.fieldId).toBe("customer_city");
    const context = observationContext(state, h.env) as { places?: { ids: string[] } };
    expect(context.places?.ids).toContain("AL/durres/ishem");
  });

  it("a village of another bashkia pays the other-cities fee; the order keeps the place by name and by id", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana Test, +355691234567", name).state;
    state = h.answer(state, "ma bje ne gjurice, ishem", { customer_city: "AL/durres/ishem", customer_address: "Gjuricë" }).state;
    expect(checkoutOf(state)!.status).toBe("waiting_approval");
    const lines = h.review(state);
    expect(lines.find(l => l.id === "delivery_fee")?.value).toBe("300 ALL");
    expect(lines.find(l => l.value === "Ishëm, Durrës")).toBeTruthy();
    const input = h.approve(state).actions[0].input;
    expect(input.city).toBe("Ishëm, Durrës");
    expect(JSON.parse(String(input.fulfillment))).toEqual({ methodId: courier, zoneId: domestic, paymentId: cash, fee: 300,
      fields: { city: "Ishëm, Durrës", address: "Gjuricë" }, place: { id: "AL/durres/ishem", name: "Ishëm", municipality: "Durrës", country: "AL" } });
  });

  it("a unit of the business's own bashkia is within the city (Kashar from Tirana)", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "Kashar, te Univers", { customer_city: "AL/tirane/kashar", customer_address: "Te Univers" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("200 ALL");
  });

  it("another country pays that country's one fee, whatever the city", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "Ferizaj, rruga Dëshmorët", { customer_city: "XK/ferizaj", customer_address: "Rruga Dëshmorët" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("700 ALL");
    expect(JSON.parse(String(h.approve(state).actions[0].input.fulfillment)).zoneId).toBe(kosovo);
  });

  it("a correction of the place changes the fee", () => {
    const h = setup();
    let state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    state = h.answer(state, "Ishëm", { customer_city: "AL/durres/ishem", customer_address: "Gjuricë" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("300 ALL");
    state = h.answer(state, "jo, në Tiranë, te Blloku", { customer_city: "AL/tirane/tirane", customer_address: "Blloku" }).state;
    expect(h.review(state).find(l => l.id === "delivery_fee")?.value).toBe("200 ALL");
  });

  it("a place the business does not deliver to is left out with a notice, and the other details stay", () => {
    const h = setup();
    let state = h.start("Dua një bluzë").state;
    const result = h.answer(state, "Ana Test, +355691234567, Shkup, Çair", { ...name, customer_city: "MK/cair-shkup", customer_address: "Çair" });
    state = result.state;
    expect(result.notices).toContainEqual(expect.objectContaining({ kind: "clarify", reason: "delivery_place_not_served", text: "Çair (Shkup), Maqedoni e Veriut" }));
    const checkout = checkoutOf(state)!;
    expect(checkout.facts.customer_city).toBeUndefined();
    expect(checkout.facts.customer_phone?.value).toBe("+355691234567");
    expect(checkout.facts.customer_address?.value).toBe("Çair");
    expect(checkout.wait?.fieldId).toBe("customer_city");
  });

  it("with another method to choose, a place one method does not serve is still kept for the other", () => {
    const h = setup({ ...config, methods: [elite, { id: pickup, kind: "pickup", label: "Marrje në dyqan", isActive: true, feeMode: "none", flatFee: null, freeAbove: null,
      eta: null, notes: null, customerFields: [], zones: [], paymentIds: [cash] }] });
    const result = h.answer(h.start("Dua një bluzë").state, "Ana, Shkup", { ...name, customer_city: "MK/cair-shkup" });
    expect(result.notices.some(n => n.reason === "delivery_place_not_served")).toBe(false);
    expect(checkoutOf(result.state)!.facts.customer_city?.value).toBe("MK/cair-shkup");
  });

  // Baseline 2026-12-12, conversation 29 (docs/aib/evaluations/2026-12-12-barriera-orders): a short phone number refused
  // the whole reading and the agent asked again for the city and address the customer had just given.
  it("keeps the name, city and address given with a phone number too short, and asks only the phone again", () => {
    const h = setup();
    const state = h.start("Dua një bluzë").state;
    const message = "Mirë... dua 2 copë, për Berat... Anisa Gjoni, telefoni 069229... adresa Rruga Myslym Shyri, pallati 32.";
    const result = h.answer(state, message, { customer_name: "Anisa Gjoni", customer_phone: "069229", customer_city: "AL/berat/berat", customer_address: "Rruga Myslym Shyri, pallati 32" });
    const checkout = checkoutOf(result.state)!;
    expect(checkout.facts.customer_name?.value).toBe("Anisa Gjoni");
    expect(checkout.facts.customer_city?.value).toBe("AL/berat/berat");
    expect(checkout.facts.customer_address?.value).toBe("Rruga Myslym Shyri, pallati 32");
    expectLeftOut(result, "customer_phone", "069229");
    expect(checkout.wait?.fieldId).toBe("customer_phone");
    // The corrected number completes the details; nothing else is asked again.
    const fixed = h.answer(result.state, "0692291234", { customer_phone: "0692291234" });
    expect(checkoutOf(fixed.state)!.facts.customer_phone?.value).toBe("0692291234");
    expect(fixed.notices.some(n => n.reason === "invalid_value")).toBe(false);
  });
  it("leaves out a value that is not a place of the list, keeping the rest", () => {
    const h = setup();
    const state = h.answer(h.start("Dua një bluzë").state, "Ana, +355691234567", name).state;
    expectLeftOut(h.answer(state, "Tirane", { customer_city: "Tirane" }), "customer_city", "Tirane");
  });
});
