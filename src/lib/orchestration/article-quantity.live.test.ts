import { describe, expect, it, vi } from "vitest";
import { initialSnapshot, type Observation } from "./contracts";
import { interpretCustomer } from "./interpret";
import { compileVisualProcesses } from "./visual-definition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { orderContext, orderQuantityField, productQuestionsOpened } from "./order-context";
import { runProcessTurn } from "./run-turn";
import type { Environment } from "./transition";
import type { VisualVersion } from "@/lib/workflows/visual/types";

/** How many of an article the customer orders, read by the real model through the whole turn (the reading, then the
 * re-reading once the product is known). Invented catalog; the messages are test data. Calls OpenAI, only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/article-quantity.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const id = "11111111-1111-4111-8111-111111111111";
const { catalog } = vi.hoisted(() => ({ catalog: { product: {} as Record<string, unknown> } }));
vi.mock("@/lib/capabilities/enforcement", () => ({ requireRuntimeModules: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const chain = { select: () => chain, eq: () => chain, order: () => chain,
    maybeSingle: async () => ({ data: table === "products" ? catalog.product : { product_fields: [] }, error: null }),
    then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }) };
  return chain;
} }) }));
const version: VisualVersion = { id: "visual", businessId: "business", createdAt: "today", graph: { version: 2, name: "Shop", flows: [
  { id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }], nodes: [
    { id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }], edges: [
      { id: "start-done", source: "start", target: "done", port: "next" }, { id: "product-done", source: "product", target: "done", port: "next" }] } };
const { key } = orderFields("order");

async function order(message: string, name: string, unit: string | null) {
  catalog.product = { id, name, price_amount: 3500, price_mode: "fixed", price_unit: unit, currency: "ALL", attributes: {} };
  const definitions = compileVisualProcesses(version), orders = orderContext([version]);
  const env: Environment = { mode: "test", now: Date.now(), promptTtlMs: 600000, definitions, startableVersionIds: new Set([version.id]), tools: [orderToolPolicy()],
    bindDependencies: (instance, eventId) => { const previous = instance.productWorkflow?.productId; instance.productWorkflow = { productId: String(instance.facts[key("productId")]?.value), workflowId: null, versionId: null }; orders.clearVariants(instance, previous, eventId); },
    resolveDefinition: (definition, instance) => orders.withVariants(definition, instance), serverFacts: (definition, instance) => orders.serverFacts(definition, instance) };
  const state = initialSnapshot("business", "conversation", "test"), deadline = Date.now() + 60000;
  const businessContext = { instructions: "", products: { status: "complete", records: [{ id, name, price_amount: 3500, currency: "ALL", ...(unit ? { price_unit: unit } : {}) }] } };
  const read = async (from: typeof state): Promise<Observation> => {
    const { observation } = await interpretCustomer({ message, state: from, env, history: [], deadline, businessContext });
    await orders.prepare(from, definitions, observation);
    return observation;
  };
  const event = { id: "turn", businessId: "business", conversationId: "conversation", actor: "customer" as const, message };
  const result = await runProcessTurn({ state, event, env, deadline, adapters: [], interpret: () => read(state),
    reread: async next => { const instanceIds = productQuestionsOpened(next, event.id, env); return instanceIds.length ? { observation: await read(next), instanceIds } : null; } });
  const item = Object.values(result.state.instances).find(i => i.facts[key("productId")]);
  console.info(`[${message}] said: ${item?.facts[orderQuantityField]?.value ?? "-"}, asks: ${item?.wait?.fieldId ?? "-"}`);
  // What the order line takes once the review is built (basketLines): the customer's number, else one.
  expect(result.notices.filter(n => n.kind === "question").length).toBeLessThan(2);
  return { quantity: item ? item.facts[orderQuantityField]?.value ?? 1 : undefined, asks: item?.wait?.fieldId };
}
describe.skipIf(!live)("how many articles, with the real model", () => {
  it.each([["dua dy barriera", 2], ["Dua ta porosis barrierën", 1], ["I'd like to order three parking barriers", 3], ["Vorrei ordinare la barriera", 1], ["e dua, por 2 cope, jam nga Durresi", 2]])("%s → %s", async (message, quantity) => {
    expect((await order(message, "Barrierë Parkimi", null)).quantity).toBe(quantity);
  }, 80000);
  it.each([["dua te porosis puzzle me 96 copa", 1], ["2 puzzle me 96 copa, dua ti porosis", 2]])("the pieces of the article are not how many: %s → %s", async (message, quantity) => {
    expect((await order(message, "Puzzle 96 copa", null)).quantity).toBe(quantity);
  }, 80000);
  it("a product priced by measure is still asked how much", async () => {
    expect((await order("dua te porosis binare", "Binare për çati", "m³")).asks).toBe(orderQuantityField);
    expect((await order("dua te porosis gjysme m3 binare", "Binare për çati", "m³")).quantity).toBe(0.5);
  }, 120000);
});
