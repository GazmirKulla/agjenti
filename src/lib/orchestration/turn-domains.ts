import type { BookingEffectGuard } from "@/lib/calendar/service";
import type { OrderCustomerIdentity } from "@/lib/orders/own-orders";
import type { Instance, Observation, ProcessDefinition, Snapshot, ToolPolicy, Value } from "./contracts";
import type { ToolAdapter } from "./execute";
import type { ProcessVersion } from "./linear-definition";
import type { Environment } from "./transition";

/** What one turn knows before any domain reads: the business, its processes and who is writing. */
export type DomainSetup = {
  businessId: string;
  mode: "live" | "test";
  /** The business's allowed modules; null means not restricted. */
  modules: string[] | null;
  versions: ProcessVersion[];
  definitions: ProcessDefinition[];
  /** The process the turn may start (the owner's, or the automatic one). */
  current: ProcessVersion | null;
  transport?: BookingEffectGuard;
  /** The channel identity as the conversation gave it. */
  customerIdentity?: OrderCustomerIdentity;
  /** The same identity, only when it belongs to this conversation. */
  ownIdentity?: OrderCustomerIdentity;
};

/** Where a live effect may run: this business and conversation, under the turn's lease. */
export type EffectScope = { businessId: string; conversationId: string; lease: BookingEffectGuard; instance: (id: string) => Instance | undefined };

export type CatalogPin = { kind: "product" | "service"; id: string };

/**
 * One kind of customer request the turn can carry (an order, a booking, a change to a booking, …). The coordinator
 * asks every domain the same questions in the same places; a domain answers only the ones it has a part in.
 */
export type TurnDomain = {
  /** Catalog entities an open request refers to, read every turn even outside the bounded catalog. */
  pins?(instance: Instance): CatalogPin[];
  /** The tools this domain's steps call, each allowed or refused by the business's modules and permissions. */
  tools?(): ToolPolicy[] | Promise<ToolPolicy[]>;
  /** Adapters that run the tools; without a scope (Chat Lab) they never reach a real system. */
  adapters?(scope: EffectScope | undefined): ToolAdapter[];
  /** Server-side reads before the message is read, and again with what it said. */
  prepare?(state: Snapshot, definitions: ProcessDefinition[], observation?: Observation): Promise<void>;
  serverFacts?(definition: ProcessDefinition, instance: Instance): Record<string, Value>;
  bindDependencies?(instance: Instance, eventId: string): void;
  resolveDefinition?(definition: ProcessDefinition, instance: Instance): ProcessDefinition;
  /** Requests whose new questions the first reading of this message could not see. */
  reread?(next: Snapshot, eventId: string, env: Environment): string[];
};

export const allows = (modules: string[] | null, ...ids: string[]) => !modules || ids.every(id => modules.includes(id));
export const usesTool = (definitions: ProcessDefinition[], tool: string) =>
  definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === tool));
