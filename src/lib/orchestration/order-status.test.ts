import { beforeEach, expect, it, vi } from "vitest";
import { orderStatusAdapter } from "./order-status";
import { runIsolated } from "@/lib/orchestration/isolated-run";
import { createIsolatedExecution, currentExecution, runWithExecution } from "@/lib/runtime/execution-context";
import type { Action } from "./contracts";
const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/orders/own-orders", () => ({ ownOrders: read }));
vi.mock("@/lib/capabilities/enforcement", () => ({ requireRuntimeModules: async () => undefined }));
const action: Action = { id: "a", instanceId: "i", stepId: "status", tool: "orders.status", toolVersion: 1, input: {}, inputDigest: "d", status: "prepared" };
const context = { businessId: "b", conversationId: "c", revision: 1, signal: new AbortController().signal };
const identity = { conversationId: "c", instagramConnectionId: "connection", instagramParticipantId: "customer" };
beforeEach(() => read.mockReset());
it("uses only the verified channel identity", async () => {
  read.mockResolvedValue([{ id: "own-order", status: "confirmed", created_at: "today" }]);
  const result = await orderStatusAdapter({ businessId: "b", conversationId: "c", identity }).execute(action, context);
  expect(read).toHaveBeenCalledWith("b", identity); expect(result.status).toBe("succeeded");
});
it("reconciles an unknown status read by repeating the same identity-scoped lookup", async () => {
  read.mockResolvedValue([{ id: "own-order", status: "confirmed", created_at: "today" }]);
  const result = await orderStatusAdapter({ businessId: "b", conversationId: "c", identity }).reconcile!(action, context);
  expect(read).toHaveBeenCalledWith("b", identity);
  expect(result).toMatchObject({ status: "succeeded" });
});
it("does not treat a missing status receipt as failure when identity cannot be verified", async () => {
  expect(await orderStatusAdapter({ businessId: "b", conversationId: "c" }).reconcile!(action, context)).toEqual({ status: "failed", output: { code: "customer_identity_unverified" } });
  await runIsolated(async () => {
    expect(await orderStatusAdapter({ businessId: "b", conversationId: "c", identity }).reconcile!(action, context)).toBeNull();
  });
  expect(read).not.toHaveBeenCalled();
});
it("does not expose customer orders without identity, across tenants or in isolated execution", async () => {
  expect((await orderStatusAdapter({ businessId: "b", conversationId: "c" }).execute(action, context)).status).toBe("failed");
  const adapter = orderStatusAdapter({ businessId: "b", conversationId: "c", identity });
  await expect(adapter.execute(action, { ...context, businessId: "foreign" })).rejects.toThrow("effect_scope_mismatch");
  await expect(runIsolated(() => adapter.execute(action, context))).rejects.toThrow("effect_scope_mismatch");
  await runIsolated(() => adapter.simulate!(action)); expect(read).not.toHaveBeenCalled();
});
it("reads in isolation only the synthetic orders a host supplied, never through the live reader", async () => {
  const adapter = orderStatusAdapter({ businessId: "b", conversationId: "c", identity });
  // Chat Lab's isolation offers no order port: nothing is read.
  expect(await runIsolated(async () => { expect(currentExecution().adapters.orderStatus).toBeUndefined(); return adapter.simulate!(action); }))
    .toEqual({ status: "simulated", realOrdersRead: false });
  const context = createIsolatedExecution();
  const synthetic = [{ id: "o", order_number: 7, created_at: "today", last_change_at: null, items: [], current_state: { source: "agjenti" as const, label: "E përcjellë", at: null, meaning: "m" } }];
  context.adapters.orderStatus = { ownOrders: async () => synthetic };
  const output = await runWithExecution(context, () => adapter.simulate!(action));
  expect(output).toEqual({ orders: JSON.stringify(synthetic), limit: 6, trackingAvailable: false });
  expect(context.effects).toEqual([{ kind: "orders.status", disposition: "SIMULATED", detail: "synthetic_orders_read" }]);
  expect(read).not.toHaveBeenCalled();
});
