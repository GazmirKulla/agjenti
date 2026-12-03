import { beforeEach, expect, it, vi } from "vitest";
import type { Action, Instance } from "./contracts";
import type { VisualVersion } from "@/lib/workflows/visual/types";

// The order adapter with the basket's lines: every line is checked against its own item before one call to the database.
const m = vi.hoisted(() => ({ rpc: vi.fn(), prices: {} as Record<string, number> }));
vi.mock("@/lib/runtime/execution-context", () => ({ isIsolatedExecution: () => false, recordExternalAction: () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
vi.mock("@/lib/orders/number", () => ({ readOrderNumber: async () => 7 }));
vi.mock("@/lib/orders/agent-photos", () => ({ agentOrderFiles: async (_b: string, _c: string, instance: Instance) => ({ files: instance.facts.photo ? { photo: [`b/c/${instance.id}.jpg`] } : null }) }));
vi.mock("./order-context", () => ({
  readOrderTerms: async (_b: string, productId: string) => ({ productName: productId, unitAmount: m.prices[productId], currency: "EUR", quantity: 1 }),
  readOrderStock: async () => "ok",
}));
vi.mock("./version-store", async () => {
  const { compileVisualProcesses } = await import("./visual-definition");
  return { loadProcessVersion: async () => version, compileProcessVersion: compileVisualProcesses, readOptionalCustomerFields: async () => [], readCheckoutFulfillment: async () => null, withCustomerPolicy: (v: unknown) => v };
});
import { orderAdapter } from "./order";
import { compileVisualProcesses } from "./visual-definition";

const version: VisualVersion = { id: "v", businessId: "b", createdAt: "today", graph: { version: 2, name: "Shop", flows: [{ id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }],
  nodes: [{ id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} }, { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }],
  edges: [{ id: "s", source: "start", target: "done", port: "next" }, { id: "p", source: "product", target: "done", port: "next" }] } };
const effect = compileVisualProcesses(version)[0].steps.find(s => s.kind === "effect")!;
const shirt = "11111111-1111-4111-8111-111111111111", mug = "22222222-2222-4222-8222-222222222222";
const item = (id: string, productId: string, photo = false): Instance => ({ id, definitionId: "order", versionId: "v", stepId: "ready", status: "waiting_event",
  facts: photo ? { photo: { fieldId: "photo", subject: "order", value: true, revision: 1, eventId: "e", evidence: "attachment:e" } } : {},
  productWorkflow: { productId, workflowId: null, versionId: null } });
const line = (instanceId: string, productId: string, unitAmount: number) => ({ instanceId, productId, productName: productId, unitAmount, currency: "EUR", quantity: 1, options: "{}" });
let instances: Record<string, Instance>;
const run = (input: Action["input"]) => orderAdapter({ businessId: "b", conversationId: "c", lease: { jobId: 1, leaseToken: "l" }, instance: id => instances[id] })
  .execute({ id: "action", instanceId: "checkout", stepId: effect.id, tool: "order.create", toolVersion: 1, input, inputDigest: "d", status: "running" },
    { businessId: "b", conversationId: "c", revision: 3, signal: new AbortController().signal } as never);
beforeEach(() => {
  m.rpc.mockReset().mockResolvedValue({ data: { dispatch: false, status: "local_only", orderId: "order-1" }, error: null });
  m.prices = { [shirt]: 25, [mug]: 8 };
  instances = { checkout: { id: "checkout", definitionId: "order", versionId: "v", stepId: effect.id, status: "waiting_effect", facts: {}, checkout: true },
    a: item("a", shirt, true), b: item("b", mug) };
});
const both = () => JSON.stringify([line("a", shirt, 25), line("b", mug, 8)]);

it("checks every line against its own item and submits one order, with each item's photos under its instance", async () => {
  const result = await run({ lines: both(), name: "Ana Test" });
  expect(result).toMatchObject({ status: "succeeded", output: { orderId: "order-1", orderNumber: 7, submissionStatus: "local_only" } });
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(m.rpc.mock.calls[0][1]).toMatchObject({ p_action: "action", p_revision: 3, p_files: { a: { photo: ["b/c/a.jpg"] } } });
});
it("refuses a line whose item holds another product, before the database", async () => {
  expect(await run({ lines: JSON.stringify([line("a", mug, 8)]), name: "Ana" })).toMatchObject({ status: "failed", output: { code: "product_dependency_unavailable" } });
  expect(m.rpc).not.toHaveBeenCalled();
});
it("refuses the whole order when one line's price changed since the review", async () => {
  m.prices[mug] = 9;
  expect(await run({ lines: both(), name: "Ana" })).toMatchObject({ status: "failed", output: { code: "commercial_terms_changed" } });
  expect(m.rpc).not.toHaveBeenCalled();
});
it("refuses lines together with a single product, an empty basket, or a line without its item", async () => {
  expect(await run({ lines: both(), productId: shirt, name: "Ana" })).toMatchObject({ output: { code: "invalid_order_scope" } });
  expect(await run({ lines: "[]", name: "Ana" })).toMatchObject({ output: { code: "invalid_order_scope" } });
  expect(await run({ lines: "not json", name: "Ana" })).toMatchObject({ output: { code: "invalid_order_scope" } });
  expect(await run({ lines: JSON.stringify([line("missing", shirt, 25)]), name: "Ana" })).toMatchObject({ output: { code: "invalid_order_scope" } });
  expect(m.rpc).not.toHaveBeenCalled();
});
