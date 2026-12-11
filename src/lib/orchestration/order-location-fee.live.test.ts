import { describe, expect, it } from "vitest";
import { interpretCustomer } from "./interpret";
import { compileVisualProcesses } from "./visual-definition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { initialSnapshot, type CustomerCommand as Command, type Snapshot } from "./contracts";
import { orderFields, orderToolPolicy } from "./order-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { basketReviewLines } from "./review-summary";
import { checkoutOf } from "./basket-test-support";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";

/** The reading of the customer's place with the real model, for a fee by destination. Only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… npx vitest run src/lib/orchestration/order-location-fee.live.test.ts
 * The messages (dialect, spelling, other languages) are test data, never runtime logic. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const cash = "aaaaaaaa-0000-4000-8000-000000000001", courier = "bbbbbbbb-0000-4000-8000-000000000001";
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


async function placeRead(message: string) {
  const h = setup();
  const state = recordPresentation(h.answer(h.start("Dua një bluzë").state, "Ana Test, +355691234567", name).state, [], 10);
  const waiting = recordPresentation(state, [checkoutOf(state)!.wait!.id], 10);
  const { observation } = await interpretCustomer({ message, state: waiting, env: { ...h.env, now: 20 }, history: [], deadline: Date.now() + 45000 });
  const facts = observation.commands.flatMap(c => c.kind === "facts" ? c.values : c.kind === "start" ? c.initialFacts : []);
  console.log("PLACE", JSON.stringify(message), JSON.stringify(facts.map(f => [f.fieldId, f.value])));
  return facts.find(f => f.fieldId === "customer_city")?.value;
}

describe.skipIf(!live)("reading the customer's place with the real model", () => {
  it.each([
    ["ma bje ne gjurice, ishem", "AL/durres/ishem"],
    ["Kashar, te Univers", "AL/tirane/kashar"],
    ["Fushekrujë, rruga e vjetër e Tiranës", "AL/kruje/fushe-kruje"],
    ["jam ne prishtine, lagjja Dardania", "XK/prishtine"],
    ["fshati Isniq, Deqan, rruga Regjep Mulaki", "XK/decan"],
    ["Please deliver to Shkodra, near Rozafa", "AL/shkoder/shkoder"],
    ["Tirane, Rruga e Kavajës 10", "AL/tirane/tirane"],
  ])("places %j", async (message, expected) => {
    expect(await placeRead(message)).toBe(expected);
  }, 60000);

  it.each([["Fierzë"], ["Paris, rue de Rivoli"]])("leaves %j unanswered instead of guessing", async message => {
    expect(await placeRead(message)).toBeUndefined();
  }, 60000);
});
