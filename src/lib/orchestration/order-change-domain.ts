import type { OrderCustomerIdentity } from "@/lib/orders/own-orders";
import { orderChangeAdapter, orderManageContext, readOwnOrderDetails } from "./order-manage";
import { orderChangeToolPolicy } from "./order-manage-definition";
import type { ProcessVersion } from "./linear-definition";
import { allows, usesTool, type DomainSetup, type TurnDomain } from "./turn-domains";

/**
 * An order the customer already placed whose details they want changed. Their orders are read first, by the
 * verified channel identity: the only ones a request can name, and they shape the definitions.
 */
export async function readOrderChanges(businessId: string, versions: ProcessVersion[], ownIdentity?: OrderCustomerIdentity) {
  const hasManage = versions.some(v => v.graph.nodes.some(n => n.kind === "order_manage"));
  const manage = orderManageContext(versions, hasManage ? await readOwnOrderDetails(businessId, ownIdentity) : null);
  return {
    definitions: manage.definitions,
    domain: ({ modules, definitions, ownIdentity }: DomainSetup): TurnDomain => ({
      tools: () => usesTool(definitions, "order.change_request") ? [orderChangeToolPolicy(allows(modules, "orders"))] : [],
      adapters: scope => [orderChangeAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, identity: ownIdentity })],
      serverFacts: (definition, instance) => manage.serverFacts(definition, instance),
      // An unfinished request about an order that can no longer change ends before the message is read.
      retire: (state, trace) => {
        const retired = state.pendingTurn ? [] : manage.retireStale(state);
        if (retired.length) trace?.({ stage: "workflow", label: "Stale order change requests ended", data: { instanceIds: retired, reason: "order_no_longer_changeable" } });
      },
      observationExtras: () => hasManage ? { customerOrders: manage.observation } : {},
      observe: observation => manage.withoutServerChoice(observation),
    }),
  };
}
