import { describe, expect, it, vi } from "vitest";
import { compileVisualProcesses } from "./visual-definition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { FulfillmentQuoteRequired, initialSnapshot, type CustomerCommand as Command, type Snapshot } from "./contracts";
import { orderFields, orderToolPolicy } from "./order-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { runProcessTurn } from "./run-turn";
import { basketReviewLines } from "./review-summary";
import { checkoutOf } from "./basket-test-support";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";

// Contract 2.1: a delivery method the business website declares and prices itself. The engine never computes its
// fee: the turn asks the website for this order and reviews only the fee the website gave.
const cod = "aaaaaaaa-0000-4000-8000-000000000001", courier = "bbbbbbbb-0000-4000-8000-000000000001";
const config: FulfillmentConfig = {
  payments: [{ id: cod, kind: "cash_on_delivery", label: "Para në dorë", instructions: null, isActive: true, externalId: "cod" }],
  methods: [{ id: courier, kind: "courier", label: "Dërgesë me korrier", isActive: true, feeMode: "external", flatFee: null, freeAbove: null, eta: null, notes: null,
    customerFields: [{ key: "city", required: true }, { key: "address", required: true }], zones: [], paymentIds: [cod], externalId: "courier-al" }],
};
const graph: VisualVersion["graph"] = { version: 2, name: "Shop", flows: [{ id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }],
  nodes: [{ id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }, { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "s", source: "start", target: "done", port: "next" }, { id: "p", source: "product", target: "done", port: "next" }] };
const { key } = orderFields("order");
const shirt = "11111111-1111-4111-8111-111111111111";
const name = { customer_name: "Ana Test", customer_phone: "+355691234567" };
const address = { customer_city: "Durrës", customer_address: "Rr. Taulantia 3" };

function setup() {
  let n = 0;
  const version = { id: "v", businessId: "b", createdAt: "today", graph, fulfillment: config } as VisualVersion & { fulfillment: FulfillmentConfig };
  const env: Environment = { mode: "test", now: 10, definitions: compileVisualProcesses(version), startableVersionIds: new Set(["v"]), tools: [orderToolPolicy()], promptTtlMs: 1000,
    id: () => `id-${++n}`,
    bindDependencies: instance => { const productId = instance.facts[key("productId")]?.value; if (typeof productId === "string") instance.productWorkflow = { productId, workflowId: null, versionId: null }; },
    serverFacts: (_d, instance) => instance.facts[key("productId")] ? { [key("productName")]: "Bluzë", [key("unitAmount")]: 1500, [key("currency")]: "ALL", [key("quantity")]: 2, [key("options")]: "{}" } : {} };
  const event = (state: Snapshot, message: string) => ({ id: `e-${state.revision}-${message.length}`, businessId: "b", conversationId: "c", actor: "customer" as const, message });
  const shown = (state: Snapshot) => recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
  const facts = (state: Snapshot, message: string, values: Record<string, string>): Command[] => [{ kind: "facts", instanceId: checkoutOf(state)!.id,
    values: Object.entries(values).map(([fieldId, value]) => ({ fieldId, value, evidence: message })) }];
  const turn = (state: Snapshot, message: string, commands: Command[], quotes?: Record<string, number>) =>
    transitionCustomer(state, event(state, message), { revision: state.revision, needsClarification: false, commands }, { ...env, fulfillmentQuotes: quotes });
  // Up to the last delivery detail: the next answer reaches the fee.
  const beforeFee = () => {
    const started = turn(initialSnapshot("b", "c", "test"), "Dua dy bluza", [{ kind: "start", definitionId: "order", versionId: "v", evidence: "Dua dy bluza",
      initialFacts: [{ fieldId: key("productId"), value: shirt, evidence: "Dua dy bluza" }] }]).state;
    return shown(turn(shown(started), "Ana Test, +355691234567", facts(started, "Ana Test, +355691234567", name)).state);
  };
  const run = (state: Snapshot, message: string, values: Record<string, string>, quote: (r: unknown) => Promise<number | null>) =>
    runProcessTurn({ state, event: event(state, message), env, deadline: Date.now() + 10000, adapters: [], quote,
      interpret: async () => ({ revision: state.revision, needsClarification: false, commands: facts(state, message, values) }) });
  const review = (state: Snapshot) => {
    const checkout = checkoutOf(state)!, definition = definitionFor(state, checkout, env);
    const step = definition.steps.find(s => s.id === checkout.stepId)!;
    return basketReviewLines(checkout, definition.fields, step.kind === "confirm" ? step.fieldIds : [], id => {
      const item = state.instances[id];
      return item ? { fields: definitionFor(state, item, env).fields, facts: item.facts } : undefined;
    }).filter(l => ["delivery_fee", "basket_total"].includes(l.id)).map(l => l.value);
  };
  return { env, turn, shown, facts, beforeFee, run, review };
}

describe("delivery the website prices", () => {
  it("asks the website with its own ids, the items and the customer's details, and never computes the fee itself", () => {
    const h = setup(), state = h.beforeFee();
    let required: FulfillmentQuoteRequired | undefined;
    try { h.turn(state, "Durrës, Rr. Taulantia 3", h.facts(state, "Durrës, Rr. Taulantia 3", address)); }
    catch (error) { required = error as FulfillmentQuoteRequired; }
    expect(required).toBeInstanceOf(FulfillmentQuoteRequired);
    expect(required!.request).toEqual({ methodId: "courier-al", kind: "courier", label: "Dërgesë me korrier", paymentId: "cod",
      fields: { city: "Durrës", address: "Rr. Taulantia 3" }, currency: "ALL", lines: [{ productId: shirt, quantity: 2, unitAmount: 1500 }] });
  });

  it("reviews and submits the fee the website gave for this order", async () => {
    const h = setup(), state = h.beforeFee();
    const quote = vi.fn(async () => 350);
    const result = await h.run(state, "Durrës, Rr. Taulantia 3", address, quote);
    expect(quote).toHaveBeenCalledOnce();
    expect(checkoutOf(result.state)!.status).toBe("waiting_approval");
    expect(h.review(result.state)).toEqual(["350 ALL", "3350 ALL"]);
    // The approval asks the website again (the terms may have changed since the review); the same fee approves.
    const ready = h.shown(result.state), checkout = checkoutOf(ready)!;
    const keyOf = (() => { try { h.turn(state, "x", h.facts(state, "x", address)); } catch (e) { return (e as FulfillmentQuoteRequired).key; } })()!;
    const approved = h.turn(ready, "Po", [{ kind: "approve", instanceId: checkout.id, waitId: checkout.wait!.id, evidence: "Po" }], { [keyOf]: 350 });
    expect(JSON.parse(String(approved.actions[0].input.fulfillment))).toEqual({ methodId: courier, zoneId: null, paymentId: cod, fee: 350, fields: { city: "Durrës", address: "Rr. Taulantia 3" } });
  });

  it("a different fee at the approval shows the review again", async () => {
    const h = setup(), state = h.beforeFee();
    const reviewed = (await h.run(state, "Durrës, Rr. Taulantia 3", address, async () => 350)).state;
    const keyOf = (() => { try { h.turn(state, "x", h.facts(state, "x", address)); } catch (e) { return (e as FulfillmentQuoteRequired).key; } })()!;
    const ready = h.shown(reviewed), checkout = checkoutOf(ready)!;
    const approved = h.turn(ready, "Po", [{ kind: "approve", instanceId: checkout.id, waitId: checkout.wait!.id, evidence: "Po" }], { [keyOf]: 500 });
    expect(approved.actions).toEqual([]);
    expect(approved.notices.some(n => n.reason === "review_terms_changed")).toBe(true);
  });

  it("without the website's answer the turn asks the customer to wait and states no fee", async () => {
    const h = setup(), state = h.beforeFee();
    for (const quote of [async () => null, async () => { throw new Error("timeout"); }]) {
      const result = await h.run(state, "Durrës, Rr. Taulantia 3", address, quote);
      expect(result.notices).toEqual([{ kind: "clarify", reason: "fulfillment_quote_unavailable" }]);
      const checkout = checkoutOf(result.state)!;
      expect(checkout.status).not.toBe("waiting_approval");
      expect(checkout.facts[key("fulfillmentFee")]).toBeUndefined();
    }
  });

  it("without a quote function (no website reachable) it is the same controlled failure", async () => {
    const h = setup(), state = h.beforeFee();
    const result = await runProcessTurn({ state, event: { id: "e", businessId: "b", conversationId: "c", actor: "customer", message: "Durrës, Rr. Taulantia 3" }, env: h.env,
      deadline: Date.now() + 10000, adapters: [],
      interpret: async () => ({ revision: state.revision, needsClarification: false, commands: h.facts(state, "Durrës, Rr. Taulantia 3", address) }) });
    expect(result.notices).toEqual([{ kind: "clarify", reason: "fulfillment_quote_unavailable" }]);
  });
});
