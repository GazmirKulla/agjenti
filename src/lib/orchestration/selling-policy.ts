/**
 * An order process never takes a product the business does not sell in the conversation (products/selling.ts). The
 * reading is told so, but a model can still start one (live test, 2026-12-13: an Italian customer asking for boards
 * sold in the shop was asked their name), so the server leaves that start out. It decides from the product's id and
 * the owner's choice, never from the customer's wording; the database refuses such an order in any case.
 */
import type { Observation, ProcessDefinition, RuntimeNotice, Snapshot } from "./contracts";
import type { GroundedProduct } from "@/lib/agents/business-grounding";
import { sellsBy } from "@/lib/products/selling";
import { orderFields } from "./order-definition";

type Sold = Pick<GroundedProduct, "id" | "selling">;
const elsewhere = (product: Sold | undefined) => Boolean(product?.selling && !sellsBy({ primary: product.selling.primary, secondary: product.selling.secondary ?? null }, "chat"));

/** The observation without the orders (and the product choices in a started order) of products sold another way, and those products. */
export function screenSellingStarts(observation: Observation, state: Pick<Snapshot, "offers" | "instances">, definitions: readonly Pick<ProcessDefinition, "id">[], products: readonly Sold[]) {
  const left: string[] = [];
  const isOrder = new Set(definitions.map(d => d.id));
  const refused = (definitionId: string | undefined, fact: { fieldId: string; value: unknown }) => {
    if (!definitionId || !isOrder.has(definitionId) || fact.fieldId !== orderFields(definitionId).key("productId")) return false;
    const product = products.find(p => p.id === fact.value);
    if (!elsewhere(product)) return false;
    if (!left.includes(product!.id)) left.push(product!.id);
    return true;
  };
  const commands = observation.commands.flatMap((command): Observation["commands"] => {
    if (command.kind === "start" || command.kind === "accept_offer") {
      const id = command.kind === "start" ? command.definitionId : Object.hasOwn(state.offers, command.offerId) ? state.offers[command.offerId].definitionId : undefined;
      return command.initialFacts.some(fact => refused(id, fact)) ? [] : [command];
    }
    if (command.kind === "facts") {
      const id = Object.hasOwn(state.instances, command.instanceId) ? state.instances[command.instanceId].definitionId : undefined;
      const values = command.values.filter(fact => !refused(id, fact));
      return values.length === command.values.length ? [command] : values.length ? [{ ...command, values }] : [];
    }
    return [command];
  });
  return { observation: left.length ? { ...observation, commands } : observation, left };
}

/** What the reply is told about them; a product sold with an offer goes to the staff, who make it. */
export function sellingNotices(left: readonly string[], products: readonly Sold[], handoff: { wording: string; inbox: boolean; already: boolean }): RuntimeNotice[] {
  const notices: RuntimeNotice[] = left.map(productId => ({ kind: "blocked", reason: "sold_another_way", productId }));
  if (handoff.inbox && !handoff.already && left.some(id => products.find(p => p.id === id)?.selling?.primary === "quote"))
    notices.push({ kind: "handoff", text: `${handoff.wording} (The customer wants a product the team makes an offer for.)` });
  return notices;
}
