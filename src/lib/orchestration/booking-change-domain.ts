import type { OrderCustomerIdentity } from "@/lib/orders/own-orders";
import { bookingManageContext, bookingChangeAdapter, bookingStatusAdapter, readOwnBookings } from "./booking-manage";
import { bookingChangeToolPolicy, bookingMineToolPolicy } from "./booking-manage-definition";
import type { ProcessVersion } from "./linear-definition";
import { allows, usesTool, type DomainSetup, type TurnDomain } from "./turn-domains";

/**
 * A booking the customer already has: asking about it, cancelling or moving it. Its bookings are read first, by
 * the verified channel identity: the only ones a process can show or change, and they shape the definitions.
 */
export async function readBookingChanges(businessId: string, versions: ProcessVersion[], ownIdentity?: OrderCustomerIdentity) {
  const hasManage = versions.some(v => v.graph.nodes.some(n => n.kind === "booking_manage"));
  const manage = bookingManageContext(versions, hasManage ? await readOwnBookings(businessId, ownIdentity) : null);
  return {
    definitions: manage.definitions,
    domain: ({ modules, definitions, ownIdentity }: DomainSetup): TurnDomain => ({
      tools: () => [
        ...usesTool(definitions, "booking.mine") ? [bookingMineToolPolicy(allows(modules, "bookings"))] : [],
        ...usesTool(definitions, "booking.change") ? [bookingChangeToolPolicy(allows(modules, "bookings", "services"))] : [],
      ],
      adapters: scope => [
        bookingStatusAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, identity: ownIdentity }),
        bookingChangeAdapter(scope && { businessId: scope.businessId, conversationId: scope.conversationId, identity: ownIdentity, lease: scope.lease }),
      ],
      serverFacts: (definition, instance) => manage.serverFacts(definition, instance),
      // An unfinished request about a booking that can no longer change ends before the message is read.
      retire: (state, trace) => {
        const retired = state.pendingTurn ? [] : manage.retireStale(state);
        if (retired.length) trace?.({ stage: "workflow", label: "Stale booking requests ended", data: { instanceIds: retired, reason: "booking_no_longer_changeable" } });
      },
      observationExtras: () => hasManage ? { customerBookings: manage.observation } : {},
      observe: observation => manage.withoutServerChoice(observation),
    }),
  };
}
