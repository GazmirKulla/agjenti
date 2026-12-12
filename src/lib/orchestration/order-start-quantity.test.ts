import { expect, it, vi } from "vitest";
import { runProcessTurn } from "./run-turn";
import { initialSnapshot, type Observation, type Snapshot } from "./contracts";
import { compileVisualProcesses } from "./visual-definition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { composeOrderQuantity, orderQuantityField, productQuestionsOpened } from "./order-context";
import type { Environment } from "./transition";
import type { VisualVersion } from "@/lib/workflows/visual/types";

// barriera, 2026-12-11: the customer asked for two of a product sold per piece. The first reading started the order
// with the item's quantity, a value only the server sets; the server refused the whole reading on every message and
// the agent asked “how many?” six times. The model is not called here: each reading is the structured result the
// server receives (the real model's reading was reproduced separately).
const product = "11111111-1111-4111-8111-111111111111";
const version: VisualVersion = { id: "visual", businessId: "business", createdAt: "today", graph: { version: 2, name: "Shop", flows: [
  { id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }], nodes: [
    { id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }], edges: [
      { id: "start-done", source: "start", target: "done", port: "next" }, { id: "product-done", source: "product", target: "done", port: "next" }] } };
const definitions = compileVisualProcesses(version), { key } = orderFields("order");
const env: Environment = { mode: "test", now: Date.now(), promptTtlMs: 60000, definitions, startableVersionIds: new Set([version.id]), tools: [orderToolPolicy()],
  resolveDefinition: (definition, instance) => instance.facts[key("productId")]?.value === product ? composeOrderQuantity(definition, "Cope") : definition,
  serverFacts: () => ({ [key("productName")]: "Barrierë", [key("unitAmount")]: 3500, [key("currency")]: "ALL", [key("quantity")]: 1, [key("options")]: "{}" }) };
const message = "Doja te merrja dy";
const event = (text: string) => ({ id: `event:${text}`, businessId: "business", conversationId: "conversation", actor: "customer" as const, message: text });
const startWithQuantity = (state: Snapshot): Observation => ({ revision: state.revision, needsClarification: false, commands: [{ kind: "start", definitionId: "order", versionId: version.id,
  evidence: message, initialFacts: [{ fieldId: key("productId"), value: product, evidence: message }, { fieldId: key("quantity"), value: 2, evidence: message }] }] });

async function turn(state: Snapshot, text: string, observation: (state: Snapshot) => Observation, reread?: (instanceId: string) => Observation) {
  const e = event(text);
  return runProcessTurn({ state, event: e, env, deadline: Date.now() + 10000, adapters: [], interpret: vi.fn(async () => observation(state)),
    reread: reread ? async next => { const ids = productQuestionsOpened(next, e.id, env); return ids.length ? { observation: reread(ids[0]), instanceIds: ids } : null; } : undefined });
}

it("starts the order when the reading also gives the item's server-set quantity, and the re-reading keeps the customer's two", async () => {
  const result = await turn(initialSnapshot("business", "conversation", "test"), message, startWithQuantity,
    instanceId => ({ revision: 1, needsClarification: false, commands: [{ kind: "facts", instanceId, values: [{ fieldId: orderQuantityField, value: 2, evidence: message }] }] }));
  const item = Object.values(result.state.instances).find(i => i.facts[key("productId")]);
  expect(item?.facts[orderQuantityField]?.value).toBe(2);
  // The server's own quantity is never taken from the reading; the re-read item's notice about it is gone.
  expect(item?.facts[key("quantity")]?.value).not.toBe(2);
  expect(result.notices.some(n => n.kind === "clarify" && n.reason === "server_value")).toBe(false);
  expect(result.notices.some(n => n.kind === "clarify" && !n.instanceId && n.reason)).toBe(false);
  expect(result.state.refusedReadings).toBeUndefined();
});

it("without a re-reading, the order still starts and asks the quantity, with a notice that the value was left out", async () => {
  const result = await turn(initialSnapshot("business", "conversation", "test"), message, startWithQuantity);
  const item = Object.values(result.state.instances).find(i => i.facts[key("productId")]);
  expect(item?.wait?.fieldId).toBe(orderQuantityField);
  expect(result.notices).toContainEqual(expect.objectContaining({ kind: "clarify", instanceId: item!.id, reason: "server_value" }));
});

it("counts the refused readings in a row and clears the count once a reading is accepted", async () => {
  const refused = (text: string) => (state: Snapshot): Observation => ({ revision: state.revision, needsClarification: false,
    commands: [{ kind: "start", definitionId: "order", versionId: version.id, evidence: text, initialFacts: [{ fieldId: "invented", value: 2, evidence: text }] }] });
  let state = initialSnapshot("business", "conversation", "test");
  for (const [n, text] of ["dy", "2", "2 pra"].entries()) {
    const result = await turn(state, text, refused(text));
    expect(result.notices).toContainEqual({ kind: "clarify", reason: "invalid_fact" });
    expect(result.state.refusedReadings).toEqual({ count: n + 1, reason: "invalid_fact" });
    state = { ...result.state, pendingTurn: undefined };
  }
  const accepted = await turn(state, message, startWithQuantity);
  expect(accepted.state.refusedReadings).toBeUndefined();
});
