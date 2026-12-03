import type { BookingEffectGuard } from "@/lib/calendar/service";
import type { TraceObserver } from "@/lib/conversations/trace";
import type { CapabilityEvent } from "@/lib/tracking/events";
import type { OrderCustomerIdentity } from "@/lib/orders/own-orders";
import type { Instance, Observation, ProcessDefinition, RuntimeNotice, Snapshot, ToolPolicy, Value } from "./contracts";
import type { ToolAdapter } from "./execute";
import type { ProcessVersion } from "./linear-definition";
import type { Environment } from "./transition";

/** What one turn knows before any domain reads: the business, its processes and who is writing. */
export type DomainSetup = {
  businessId: string;
  mode: "live" | "test";
  /** The business's allowed modules; null means not restricted. */
  modules: string[] | null;
  /** Every version the turn may touch, including ones an earlier request is pinned to. */
  versions: ProcessVersion[];
  /** The versions in force now (the owner's process and the automatic one beside it). */
  currentVersions: ProcessVersion[];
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

/** What a domain adds to the turn's context, read once together with the business's other sources. */
export type DomainContext = {
  /** Booking flows whose free times the reading may look up. */
  bookingLookups: { definitionId: string; versionId: string; serviceIds: string[] }[];
  /** The business calendar's time zone, when its settings were read. */
  businessTimezone: string | null;
};
export const emptyDomainContext: DomainContext = { bookingLookups: [], businessTimezone: null };

export type AvailabilityRow = { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string };
/** The turn after the state machine moved: a domain may turn a notice into a question (e.g. a time no longer free). */
export type AfterTurn = { state: Snapshot; notices: RuntimeNotice[]; eventId: string; services: { id: string; booking_enabled?: boolean | null }[] };
export type TurnEvent = Omit<CapabilityEvent, "businessId" | "mode">;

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
  context?(): Promise<Partial<DomainContext>>;
  /** Ends open requests that can no longer go on, before the message is read. */
  retire?(state: Snapshot, trace?: TraceObserver): void;
  /** What the reading sees of this domain besides the process (e.g. the customer's own bookings). */
  observationExtras?(): Record<string, unknown>;
  /** The reading with what only the server may choose removed. */
  observe?(observation: Observation): Observation;
  /** Server reads after the turn, for the reply, with their tracking events. */
  afterTurn?(turn: AfterTurn): Promise<{ availability?: AvailabilityRow[]; events: TurnEvent[] }>;
};

export const allows = (modules: string[] | null, ...ids: string[]) => !modules || ids.every(id => modules.includes(id));
export const usesTool = (definitions: ProcessDefinition[], tool: string) =>
  definitions.some(d => d.steps.some(s => s.kind === "effect" && s.tool === tool));
