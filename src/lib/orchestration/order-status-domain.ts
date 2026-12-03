import { orderStatusAdapter } from "./order-status";
import { allows, usesTool, type DomainSetup, type TurnDomain } from "./turn-domains";

/** The status of an order the customer already placed, read by the channel identity. */
export function orderStatusDomain({ modules, definitions, customerIdentity }: DomainSetup): TurnDomain {
  return {
    tools: () => usesTool(definitions, "orders.status") ? [{ key: "orders.status", version: 1, effect: "read", approval: "none", allowed: allows(modules, "orders"), inputs: [] }] : [],
    adapters: scope => [orderStatusAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, identity: customerIdentity })],
  };
}
