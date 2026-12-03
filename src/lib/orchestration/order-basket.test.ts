import { describe, expect, it } from "vitest";
import { compileVisualProcesses } from "./visual-definition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { initialSnapshot, type CustomerCommand as Command, type Observation, type Snapshot } from "./contracts";
import { MAX_BASKET_LINES, orderFields, orderToolPolicy } from "./order-definition";
import { definitionFor, recordPresentation, transitionActionResult, transitionCustomer, type Environment } from "./transition";
import { basketReviewLines } from "./review-summary";
import { checkoutOf, items, linesOf } from "./basket-test-support";

// Several products in one order: each product is its own item; the server keeps one checkout with one review.
// The model's reading of each message is given as the structured observation the server receives; the wording
// (any language) is the model's job, so the same commands stand for every paraphrase.
const version: VisualVersion = { id: "v", businessId: "b", createdAt: "today", graph: { version: 2, name: "Shop", flows: [{ id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product", "size"] }],
  nodes: [{ id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }, { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "size", kind: "collect", label: "Size", position: { x: 0, y: 0 }, config: { fieldKey: "size", fieldType: "text", prompt: "Size?" } }, { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "s", source: "start", target: "done", port: "next" }, { id: "p", source: "product", target: "size", port: "next" }, { id: "d", source: "size", target: "done", port: "next" }] } };
const { key } = orderFields("order");
const shirt = "11111111-1111-4111-8111-111111111111", mug = "22222222-2222-4222-8222-222222222222";
const catalog: Record<string, { name: string; price: number }> = { [shirt]: { name: "Bluzë", price: 25 }, [mug]: { name: "Filxhan", price: 8 } };
const customer = { customer_name: "Ana Test", customer_phone: "+355691234567", customer_city: "Tirane", customer_address: "Rruga 1" };

function setup() {
  let now = 10, ids = 0;
  const env: Environment = { mode: "test", now, definitions: compileVisualProcesses(version), startableVersionIds: new Set(["v"]), tools: [orderToolPolicy()], promptTtlMs: 1000,
    id: () => `id-${++ids}`,
    bindDependencies: instance => { const productId = instance.facts[key("productId")]?.value; if (typeof productId === "string") instance.productWorkflow = { productId, workflowId: null, versionId: null }; },
    serverFacts: (_definition, instance) => {
      const product = catalog[String(instance.facts[key("productId")]?.value)];
      return product ? { [key("productName")]: product.name, [key("unitAmount")]: product.price, [key("currency")]: "EUR", [key("quantity")]: 1,
        [key("options")]: JSON.stringify({ size: instance.facts.size?.value ?? null }) } : {};
    } };
  const turn = (state: Snapshot, message: string, commands: Command[], extra: Partial<Observation> = {}) =>
    transitionCustomer(state, { id: `e-${message.length}-${state.revision}`, businessId: "b", conversationId: "c", actor: "customer", message },
      { revision: state.revision, needsClarification: false, commands, ...extra }, { ...env, now });
  const order = (state: Snapshot, message: string, product: string, size: string, withCustomer = false) => turn(state, message, [{ kind: "start", definitionId: "order", versionId: "v", evidence: message,
    initialFacts: Object.entries({ [key("productId")]: product, size, ...(withCustomer ? customer : {}) }).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) }]);
  const shown = (state: Snapshot) => recordPresentation(state, [checkoutOf(state)!.wait!.id], now);
  const approve = (state: Snapshot, message = "Po, vazhdo") => {
    const checkout = checkoutOf(state)!;
    return turn(state, message, [{ kind: "approve", instanceId: checkout.id, waitId: checkout.wait!.id, evidence: message }]);
  };
  return { env, turn, order, shown, approve, later: (ms: number) => { now += ms; } };
}
const lines = (state: Snapshot) => JSON.parse(String(checkoutOf(state)!.facts[key("lines")].value)) as { instanceId: string; productId: string; productName: string; unitAmount: number }[];

describe("several items in one order", () => {
  it("two products in one conversation: one checkout, one review of both, one order with both lines", () => {
    const h = setup();
    const first = h.order(initialSnapshot("b", "c", "test"), "Dua një bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true);
    // The item is ready; the checkout already has the customer's details and shows the review of one item.
    expect(items(first.state)[0].status).toBe("waiting_event");
    expect(checkoutOf(first.state)?.status).toBe("waiting_approval");
    const second = h.order(h.shown(first.state), "edhe një filxhan L", mug, "L");
    expect(Object.values(second.state.instances).filter(i => i.checkout)).toHaveLength(1);
    expect(lines(second.state).map(l => [l.productName, l.unitAmount])).toEqual([["Bluzë", 25], ["Filxhan", 8]]);
    // The review changed with the new item: it is shown again (a new wait) before anything can be approved.
    expect(checkoutOf(second.state)!.wait!.id).not.toBe(checkoutOf(first.state)!.wait!.id);
    const approved = h.approve(h.shown(second.state));
    expect(approved.actions).toHaveLength(1);
    expect(approved.actions[0].input.productId).toBeUndefined();
    expect(linesOf(approved.actions[0]).map(l => l.productId)).toEqual([shirt, mug]);
    expect(approved.actions[0].input).toMatchObject({ name: "Ana Test", phone: "+355691234567" });
    // The simulated order closes the checkout and both items; nothing is left in the basket.
    const action = approved.actions[0];
    const done = transitionActionResult(approved.state, { instanceId: action.instanceId, actionId: action.id, status: "simulated", output: { localOrderCreated: false } }, h.env);
    expect(items(done.state).map(i => i.status)).toEqual(["completed", "completed"]);
    expect(checkoutOf(done.state)).toBeUndefined();
  });

  it("two items chosen in one message keep the customer's order, whatever their identities", () => {
    const h = setup();
    // Identities that sort the other way round: the second item's id comes first alphabetically.
    let n = 0;
    h.env.id = () => `${String.fromCharCode(122 - n)}-${++n}`;
    const message = "Dua dy bluza: e para S, e dyta L. Ana Test +355691234567 Tirane Rruga 1";
    const start = (size: string) => ({ kind: "start" as const, definitionId: "order", versionId: "v", evidence: message,
      initialFacts: Object.entries({ [key("productId")]: shirt, size, ...customer }).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) });
    const both = h.turn(initialSnapshot("b", "c", "test"), message, [start("S"), start("L")]);
    expect(items(both.state).map(i => i.started)).toEqual([1, 2]);
    expect(lines(both.state).map(l => JSON.parse(String((l as Record<string, unknown>).options)).size)).toEqual(["S", "L"]);
  });

  it("an approval of the review shown before an item was added does not order", () => {
    const h = setup();
    const first = h.order(initialSnapshot("b", "c", "test"), "Bluzë M për Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true);
    const shown = h.shown(first.state), oldWait = checkoutOf(shown)!.wait!.id;
    const added = h.order(shown, "shto edhe një filxhan L", mug, "L");
    expect(() => h.turn(added.state, "Po", [{ kind: "approve", instanceId: checkoutOf(added.state)!.id, waitId: oldWait, evidence: "Po" }])).toThrow("invalid_approval_target");
  });

  it("removing an item shows the review again; removing the last one ends the checkout without an order", () => {
    const h = setup();
    let state = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state;
    state = h.order(h.shown(state), "dhe filxhan L", mug, "L").state;
    const [shirtItem, mugItem] = items(state);
    const removed = h.turn(h.shown(state), "hiqe filxhanin", [{ kind: "cancel", instanceId: mugItem.id, evidence: "hiqe filxhanin" }]);
    expect(lines(removed.state).map(l => l.productName)).toEqual(["Bluzë"]);
    expect(removed.notices.some(n => n.kind === "approval" && n.instanceId === checkoutOf(removed.state)!.id)).toBe(true);
    const empty = h.turn(h.shown(removed.state), "s'dua asgjë", [{ kind: "cancel", instanceId: shirtItem.id, evidence: "s'dua asgjë" }]);
    expect(checkoutOf(empty.state)).toBeUndefined();
    expect(empty.actions).toEqual([]);
  });

  it("a ready item can be corrected; the review shows the new choice", () => {
    const h = setup();
    const first = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true);
    const item = items(first.state)[0];
    const corrected = h.turn(h.shown(first.state), "jo, e dua L", [{ kind: "facts", instanceId: item.id, values: [{ fieldId: "size", value: "L", evidence: "L" }] }]);
    expect(corrected.state.instances[item.id].status).toBe("waiting_event");
    expect(corrected.state.instances[item.id].facts[key("options")].value).toBe('{"size":"L"}');
    expect(checkoutOf(corrected.state)!.wait!.id).not.toBe(checkoutOf(first.state)!.wait!.id);
    expect(linesOf(h.approve(h.shown(corrected.state)).actions[0])[0]).toMatchObject({ options: '{"size":"L"}' });
  });

  it("declining the review drops the whole order: no order, no new checkout", () => {
    const h = setup();
    let state = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state;
    state = h.shown(h.order(h.shown(state), "dhe filxhan L", mug, "L").state);
    const checkout = checkoutOf(state)!;
    const declined = h.turn(state, "Jo, nuk e dua më", [{ kind: "decline", instanceId: checkout.id, waitId: checkout.wait!.id, evidence: "Jo, nuk e dua më" }]);
    expect(declined.actions).toEqual([]);
    expect(checkoutOf(declined.state)).toBeUndefined();
    expect(items(declined.state).map(i => i.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("agreeing to a review that expired shows the current one again and does not order", () => {
    const h = setup();
    const state = h.shown(h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state);
    h.later(5000);
    const late = h.approve(state, "Po");
    expect(late.actions).toEqual([]);
    expect(late.notices.some(n => n.kind === "approval")).toBe(true);
  });

  it("an unclear message changes nothing and never orders", () => {
    const h = setup();
    const state = h.shown(h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state);
    const unclear = h.turn(state, "atë të dytën?", [], { needsClarification: true });
    expect(unclear.actions).toEqual([]);
    expect(checkoutOf(unclear.state)!.wait!.id).toBe(checkoutOf(state)!.wait!.id);
  });

  it("the checkout takes only the customer's details; a product is always its own item", () => {
    const h = setup();
    const state = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state;
    expect(() => h.turn(state, "filxhan", [{ kind: "facts", instanceId: checkoutOf(state)!.id, values: [{ fieldId: key("productId"), value: mug, evidence: "filxhan" }] }])).toThrow("invalid_fact");
  });

  it(`one order holds at most ${MAX_BASKET_LINES} items`, () => {
    const h = setup();
    let state = h.order(initialSnapshot("b", "c", "test"), "Bluzë 1, Ana Test +355691234567 Tirane Rruga 1", shirt, "1", true).state;
    for (let n = 2; n <= MAX_BASKET_LINES; n++) state = h.order(state, `bluzë ${n}`, shirt, String(n)).state;
    const full = h.order(state, "edhe një filxhan", mug, "L");
    expect(lines(full.state)).toHaveLength(MAX_BASKET_LINES);
    expect(full.notices).toContainEqual(expect.objectContaining({ kind: "blocked", reason: "basket_full" }));
  });

  it("an order that could not be created keeps its items; the next message reviews them again", () => {
    const h = setup();
    const approved = h.approve(h.shown(h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state));
    const action = approved.actions[0];
    const failed = transitionActionResult(approved.state, { instanceId: action.instanceId, actionId: action.id, status: "failed", output: { code: "out_of_stock" } }, h.env);
    expect(items(failed.state)[0].status).toBe("waiting_event");
    const again = h.turn(failed.state, "çfarë ndodhi?", []);
    expect(checkoutOf(again.state)?.status).toBe("waiting_approval");
    expect(again.actions).toEqual([]);
  });

  it("an item still at its own review from before the basket joins the basket", () => {
    const h = setup();
    const ready = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state;
    // As saved by the previous release: the item itself waits at the review, with no checkout.
    const legacy = structuredClone(ready), item = items(legacy)[0], checkout = checkoutOf(legacy)!;
    item.stepId = checkout.stepId; item.status = "waiting_approval"; item.wait = { ...checkout.wait!, instanceId: item.id };
    delete legacy.instances[checkout.id]; legacy.focusId = item.id;
    const next = h.turn(legacy, "Po", []);
    expect(next.state.instances[item.id].status).toBe("waiting_event");
    expect(lines(next.state).map(l => l.instanceId)).toEqual([item.id]);
    expect(next.actions).toEqual([]);
  });

  it("asks one item at a time, and reviews only when every item is answered", () => {
    const h = setup();
    const message = "Dua një bluzë dhe një filxhan, Ana Test +355691234567 Tirane Rruga 1";
    const start = (product: string, withCustomer: boolean): Command => ({ kind: "start", definitionId: "order", versionId: "v", evidence: message,
      initialFacts: Object.entries({ [key("productId")]: product, ...(withCustomer ? customer : {}) }).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) });
    const first = h.turn(initialSnapshot("b", "c", "test"), message, [start(shirt, true), start(mug, false)]);
    const [shirtItem, mugItem] = items(first.state);
    // Both wait for their size, but only the first is asked; there is no checkout yet.
    expect(first.notices.filter(n => n.kind === "question").map(n => n.instanceId)).toEqual([shirtItem.id]);
    expect(checkoutOf(first.state)).toBeUndefined();
    expect(first.state.focusId).toBe(shirtItem.id);
    const asked = recordPresentation(first.state, [shirtItem.wait!.id], 10);
    const second = h.turn(asked, "M", [{ kind: "facts", instanceId: shirtItem.id, values: [{ fieldId: "size", value: "M", evidence: "M" }] }]);
    // The shirt is ready; now the mug is asked, and still no review.
    expect(second.notices.filter(n => n.kind === "question").map(n => n.instanceId)).toEqual([mugItem.id]);
    expect(second.notices.some(n => n.kind === "approval")).toBe(false);
    expect(second.state.focusId).toBe(mugItem.id);
    const third = h.turn(recordPresentation(second.state, [second.state.instances[mugItem.id].wait!.id], 10), "L", [{ kind: "facts", instanceId: mugItem.id, values: [{ fieldId: "size", value: "L", evidence: "L" }] }]);
    expect(lines(third.state).map(l => l.productName)).toEqual(["Bluzë", "Filxhan"]);
    expect(third.notices.filter(n => n.kind === "approval").map(n => n.instanceId)).toEqual([checkoutOf(third.state)!.id]);
  });

  it("an approval while another item is still being answered does not order; the review comes after it", () => {
    const h = setup();
    const reviewed = h.shown(h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state);
    const message = "edhe një filxhan";
    const adding = h.turn(reviewed, message, [{ kind: "start", definitionId: "order", versionId: "v", evidence: message, initialFacts: [{ fieldId: key("productId"), value: mug, evidence: "filxhan" }] }]);
    // The mug's size is asked; the earlier review is held back.
    expect(adding.notices.map(n => n.kind)).toEqual(["question"]);
    const early = h.approve(adding.state, "Po");
    expect(early.actions).toEqual([]);
    expect(checkoutOf(early.state)!.status).toBe("waiting_approval");
  });

  it("the review lists each item, the total, then the customer's details, with the server's values", () => {
    const h = setup();
    let state = h.order(initialSnapshot("b", "c", "test"), "Bluzë M, Ana Test +355691234567 Tirane Rruga 1", shirt, "M", true).state;
    state = h.order(h.shown(state), "dhe filxhan L", mug, "L").state;
    const checkout = checkoutOf(state)!, definition = definitionFor(state, checkout, h.env);
    const step = definition.steps.find(s => s.id === checkout.stepId)!;
    const review = basketReviewLines(checkout, definition.fields, step.kind === "confirm" ? step.fieldIds : [], id => ({ fields: definitionFor(state, state.instances[id], h.env).fields, facts: state.instances[id].facts }));
    const values = review.map(line => line.value);
    expect(values.indexOf("Bluzë")).toBeLessThan(values.indexOf("Filxhan"));
    expect(review.find(line => line.id === "basket_total")?.value).toBe("33 EUR");
    expect(values.indexOf("Ana Test")).toBeGreaterThan(review.findIndex(line => line.id === "basket_total"));
    expect(new Set(review.map(line => line.id)).size).toBe(review.length);
    expect(review.some(line => line.value.includes("instanceId"))).toBe(false);
  });
});
