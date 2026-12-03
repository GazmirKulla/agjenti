import { orderAdapter } from "./order";
import { orderContext, productQuestionsOpened } from "./order-context";
import { orderFields, orderToolPolicy } from "./order-definition";
import { allows, usesTool, type DomainSetup, type TurnDomain } from "./turn-domains";

/** Orders of a catalog product: the chosen product, its variants and questions, and the order it places. */
export function orderDomain({ versions, definitions, modules }: DomainSetup): TurnDomain {
  const orders = orderContext(versions);
  const hasOrders = definitions.some(d => d.fields.some(f => f.id === orderFields(d.id).key("productId")));
  const productOf = (instance: Parameters<NonNullable<TurnDomain["pins"]>>[0]) => instance.facts[orderFields(instance.definitionId).key("productId")]?.value;
  return {
    pins: instance => { const productId = productOf(instance); return typeof productId === "string" ? [{ kind: "product", id: productId }] : []; },
    tools: () => usesTool(definitions, "order.create") ? [{ ...orderToolPolicy(), allowed: allows(modules, "orders", "products") }] : [],
    adapters: scope => [orderAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, lease: scope.lease, instance: scope.instance })],
    prepare: async (state, defs, observation) => { if (hasOrders) await orders.prepare(state, defs, observation); },
    serverFacts: (definition, instance) => orders.serverFacts(definition, instance),
    // The product the customer chose is pinned on the order (the server checks it at submission); no workflow is
    // ever attached to it. A different product never keeps the previous one's answers.
    bindDependencies: (instance, eventId) => {
      const previous = instance.productWorkflow?.productId;
      const productId = productOf(instance);
      if (typeof productId === "string" && productId !== previous) instance.productWorkflow = { productId, workflowId: null, versionId: null };
      orders.clearVariants(instance, previous, eventId);
    },
    resolveDefinition: (definition, instance) => orders.withVariants(definition, instance),
    // A product named for the first time in this message adds its own questions (format, text, photo…), which the
    // first reading could not see.
    reread: (next, eventId, env) => hasOrders ? productQuestionsOpened(next, eventId, env) : [],
  };
}
