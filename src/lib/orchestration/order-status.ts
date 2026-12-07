import { ownOrders, type OrderCustomerIdentity, type OrderSummary } from "@/lib/orders/own-orders";
import { requireRuntimeModules } from "@/lib/capabilities/enforcement";
import { currentExecution, isIsolatedExecution, recordExternalAction } from "@/lib/runtime/execution-context";
import type { EffectResult, ToolAdapter } from "./execute";
import { TransitionError } from "./contracts";

/** What the reply composer reads: the same in a live read and in an isolated read of synthetic orders. */
const statusOutput = (orders: OrderSummary[]) => ({ orders: JSON.stringify(orders), limit: 6, trackingAvailable: orders.some(order => order.shipment) });

/** Identity is supplied by the verified channel, never by the observation or action input. */
export function orderStatusAdapter(scope?: { businessId: string; conversationId: string; identity?: OrderCustomerIdentity }): ToolAdapter {
  return { key: "orders.status", version: 1,
    async execute(_action, context): Promise<EffectResult> {
      if (isIsolatedExecution() || !scope || scope.businessId !== context.businessId || scope.conversationId !== context.conversationId) throw new TransitionError("effect_scope_mismatch");
      await requireRuntimeModules(scope.businessId, ["orders"]);
      const identity = scope.identity;
      if (!identity || identity.conversationId !== scope.conversationId) return { status: "failed", output: { code: "customer_identity_unverified" } };
      try {
        const orders = await ownOrders(scope.businessId, identity);
        if (!orders) return { status: "failed", output: { code: "customer_identity_unverified" } };
        return { status: "succeeded", output: statusOutput(orders) };
      } catch { return { status: "failed", output: { code: "order_status_unavailable" } }; }
    },
    async reconcile(_action, context): Promise<EffectResult | null> {
      if (isIsolatedExecution() || !scope || scope.businessId !== context.businessId || scope.conversationId !== context.conversationId) return null;
      try {
        await requireRuntimeModules(scope.businessId, ["orders"]);
        const identity = scope.identity;
        if (!identity || identity.conversationId !== scope.conversationId) return { status: "failed", output: { code: "customer_identity_unverified" } };
        const orders = await ownOrders(scope.businessId, identity);
        if (!orders) return { status: "failed", output: { code: "customer_identity_unverified" } };
        return { status: "succeeded", output: statusOutput(orders) };
      } catch { return null; }
    },
    async simulate(): Promise<Record<string, string | number | boolean>> {
      // Isolated: only synthetic orders the host supplied, already scoped to one identity (the benchmark); otherwise none.
      const port = currentExecution().adapters.orderStatus;
      if (!port) {
        recordExternalAction({ kind: "orders.status", disposition: "SIMULATED", detail: "no_customer_orders_read" });
        return { status: "simulated", realOrdersRead: false };
      }
      recordExternalAction({ kind: "orders.status", disposition: "SIMULATED", detail: "synthetic_orders_read" });
      const orders = await port.ownOrders();
      return orders ? statusOutput(orders) : { code: "customer_identity_unverified" };
    },
  };
}
