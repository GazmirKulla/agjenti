import { expect, it, vi } from "vitest";
import { runProcessTurn } from "./run-turn";
import { checkoutOf } from "./basket-test-support";
import { initialSnapshot, type Observation, type Snapshot } from "./contracts";
import { compileVisualProcesses } from "./visual-definition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { composeCustomerQuestions, composeVariantChoices, productQuestionsOpened } from "./order-context";
import type { Environment } from "./transition";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import type { BusinessField } from "@/lib/items/fields";
import type { ProductVariant } from "@/lib/products/variants";

// A product named for the first time adds its own questions (here, the length). The first reading of a
// message cannot see them; a second reading of the same message, and the customer's earlier ones, can.
// The model is not called here: each reading is the structured result the server receives.
const product = "11111111-1111-4111-8111-111111111111";
const version: VisualVersion = { id: "visual", businessId: "business", createdAt: "today", graph: { version: 2, name: "Shop", flows: [
  { id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }], nodes: [
    { id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }], edges: [
      { id: "start-done", source: "start", target: "done", port: "next" }, { id: "product-done", source: "product", target: "done", port: "next" }] } };
const fields: BusinessField[] = [{ key: "gjatesia", label: "Gjatësia", type: "select", unit: "cm", variant: true }];
const variants: ProductVariant[] = [{ options: { gjatesia: "80" }, sku: null, price_amount: 500, is_active: true }, { options: { gjatesia: "120" }, sku: null, price_amount: 800, is_active: true }];
const definitions = compileVisualProcesses(version), { key } = orderFields("order");
const env: Environment = { mode: "test", now: Date.now(), promptTtlMs: 60000, definitions, startableVersionIds: new Set([version.id]), tools: [orderToolPolicy()],
  resolveDefinition: (definition, instance) => instance.facts[key("productId")]?.value === product ? composeVariantChoices(definition, variants, fields) : definition,
  serverFacts: () => ({ [key("productName")]: "Dorezë druri", [key("unitAmount")]: 800, [key("currency")]: "ALL", [key("quantity")]: 1, [key("options")]: "{}" }) };
const customer = { customer_name: "Ana Test", customer_phone: "+355691234567", customer_city: "Tirane", customer_address: "Rruga 1" };
const event = (message: string) => ({ id: `event:${message.length}`, businessId: "business", conversationId: "conversation", actor: "customer" as const, message });
// The first reading starts the order with the product and the contact only: the length is not a field yet.
const start = (state: Snapshot, message: string, quote: string): Observation => ({ revision: state.revision, needsClarification: false, commands: [{ kind: "start", definitionId: "order", versionId: version.id, evidence: message,
  initialFacts: [{ fieldId: key("productId"), value: product, evidence: quote }, ...Object.entries(customer).map(([fieldId, value]) => ({ fieldId, value, evidence: message }))] }] });
const facts = (state: Snapshot, instanceId: string, values: { fieldId: string; value: string; evidence: string }[]): Observation =>
  ({ revision: state.revision, needsClarification: false, commands: [{ kind: "facts", instanceId, values }] });
const message = `Dorezë druri, 120 cm, ${Object.values(customer).join(", ")}`;
async function turn(state: Snapshot, text: string, reread?: (next: Snapshot, ids: string[]) => Observation | Promise<Observation>) {
  const e = event(text);
  let asked: string[] = [];
  const result = await runProcessTurn({ state, event: e, env, deadline: Date.now() + 10000, adapters: [],
    interpret: vi.fn(async () => start(state, text, "Dorezë druri")),
    reread: reread ? async next => { asked = productQuestionsOpened(next, e.id, env); return asked.length ? { observation: await reread(next, asked), instanceIds: asked } : null; } : undefined });
  const instance = Object.values(result.state.instances)[0];
  return { result, instance, asked };
}

it("without a second reading, the length the customer gave with the product is asked again", async () => {
  const { instance, result } = await turn(initialSnapshot("business", "conversation", "test"), message);
  expect(instance.wait?.fieldId).toBe("variant_gjatesia");
  expect(result.notices.some(n => n.kind === "question" && n.field?.id === "variant_gjatesia")).toBe(true);
});
it("reads the message again once the product is known: the length is kept, the turn moves one revision, the summary is next", async () => {
  const { instance, result, asked } = await turn(initialSnapshot("business", "conversation", "test"), message,
    (next, ids) => facts(next, ids[0], [{ fieldId: "variant_gjatesia", value: "120", evidence: "120 cm" }]));
  expect(asked).toEqual([instance.id]);
  expect(instance.facts.variant_gjatesia).toMatchObject({ value: "120", evidence: "120 cm" });
  expect(result.state.revision).toBe(1);
  // The item is ready; the basket's review (with the customer's details already given) is next.
  expect(instance.wait?.kind).toBe("event");
  expect(checkoutOf(result.state)?.wait?.kind).toBe("approval");
  // The question the first reading prepared for the length is replaced, not sent.
  expect(result.notices.some(n => n.kind === "question" && n.field?.id === "variant_gjatesia")).toBe(false);
});
it("uses an answer from the customer's earlier message of the same request", async () => {
  const state = initialSnapshot("business", "conversation", "test");
  state.history = [{ role: "user", content: "E dua në 120 cm", at: Date.now() - 60000 }];
  const { instance } = await turn(state, `Dorezë druri. ${Object.values(customer).join(", ")}`,
    (next, ids) => facts(next, ids[0], [{ fieldId: "variant_gjatesia", value: "120", evidence: "120 cm" }]));
  expect(instance.facts.variant_gjatesia?.value).toBe("120");
});
it("keeps the first reading when the second one quotes words the customer did not write", async () => {
  const { instance } = await turn(initialSnapshot("business", "conversation", "test"), message,
    (next, ids) => facts(next, ids[0], [{ fieldId: "variant_gjatesia", value: "80", evidence: "80 cm" }]));
  expect(instance.facts.variant_gjatesia).toBeUndefined();
  expect(instance.wait?.fieldId).toBe("variant_gjatesia");
});
it("keeps the first reading when the second one offers a value the product does not have", async () => {
  const { instance } = await turn(initialSnapshot("business", "conversation", "test"), message,
    (next, ids) => facts(next, ids[0], [{ fieldId: "variant_gjatesia", value: "150", evidence: "120 cm" }]));
  expect(instance.wait?.fieldId).toBe("variant_gjatesia");
});
it("keeps the first reading when the second one fails", async () => {
  const { instance, result } = await turn(initialSnapshot("business", "conversation", "test"), message, () => { throw new Error("provider"); });
  expect(instance.wait?.fieldId).toBe("variant_gjatesia");
  expect(result.state.revision).toBe(1);
});
it("takes only facts for the orders it was asked about: other commands and other instances are ignored", async () => {
  const { instance } = await turn(initialSnapshot("business", "conversation", "test"), message, next => ({ revision: next.revision, needsClarification: false, commands: [
    { kind: "facts", instanceId: "another-instance", values: [{ fieldId: "variant_gjatesia", value: "120", evidence: "120 cm" }] },
    { kind: "cancel", instanceId: Object.keys(next.instances)[0], evidence: "Dorezë druri" }] }) as Observation);
  expect(instance.status).toBe("waiting_input");
  expect(instance.wait?.fieldId).toBe("variant_gjatesia");
});
it("does not read again when the product was already known before this message", async () => {
  const first = await turn(initialSnapshot("business", "conversation", "test"), message);
  const state = { ...first.result.state, pendingTurn: undefined };
  const later = event("120 cm");
  expect(productQuestionsOpened(state, later.id, env)).toEqual([]);
});
it("gives the product's photo question the photo the customer sent with the order, and does not read again without one", async () => {
  const askPhoto: BusinessField[] = [{ key: "dizajni", label: "Dizajni", type: "photo", ask: true }];
  const photo = { id: "22222222-2222-4222-8222-222222222222:0", at: Date.now() - 1000 };
  const text = `Dorezë druri me këtë foto, ${Object.values(customer).join(", ")}`, e = event(text);
  const run = async (customerPhotos: typeof photo[]) => {
    const photoEnv: Environment = { ...env, customerPhotos, resolveDefinition: (definition, instance) => instance.facts[key("productId")]?.value === product
      ? composeCustomerQuestions(definition, askPhoto) : definition };
    const reread = vi.fn(async (next: Snapshot) => {
      const ids = productQuestionsOpened(next, e.id, photoEnv);
      return ids.length ? { instanceIds: ids, observation: { revision: next.revision, needsClarification: false,
        commands: [{ kind: "use_photo" as const, instanceId: ids[0], fieldId: "ask_dizajni", photos: [photo.id], evidence: "me këtë foto" }] } } : null;
    });
    const state = initialSnapshot("business", "conversation", "test");
    const { state: next } = await runProcessTurn({ state, event: e, env: photoEnv, deadline: Date.now() + 10000, adapters: [], interpret: async () => start(state, text, "Dorezë druri"), reread });
    return Object.values(next.instances)[0];
  };
  expect((await run([photo])).facts.ask_dizajni).toMatchObject({ value: true, media: [photo.id] });
  expect((await run([])).wait?.fieldId).toBe("ask_dizajni");
});
