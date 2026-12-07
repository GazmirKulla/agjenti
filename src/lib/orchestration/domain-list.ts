import type { ProcessDefinition } from "./contracts";
import { orderDomain } from "./order-domain";
import { bookingDomain } from "./booking-domain";
import { readBookingChanges } from "./booking-change-domain";
import { readOrderChanges } from "./order-change-domain";
import { serviceDomain } from "./service-domain";
import { orderStatusDomain } from "./order-status-domain";
import { businessProvisionDomain } from "./business-provision-domain";
import type { DomainSetup, TurnDomain } from "./turn-domains";

/**
 * Every kind of request a turn can carry, and the definitions as those domains shape them (a booking change limits
 * the booking choice to the customer's own bookings, read first). A new kind of request is added here, not in the
 * coordinator. The order is the order of their catalog pins: products, then services.
 */
export async function turnDomains(base: Omit<DomainSetup, "definitions">, compiled: ProcessDefinition[]): Promise<{ definitions: ProcessDefinition[]; domains: TurnDomain[] }> {
  const [changes, orderChanges] = await Promise.all([readBookingChanges(base.businessId, base.versions, base.ownIdentity),
    readOrderChanges(base.businessId, base.versions, base.ownIdentity)]);
  const setup: DomainSetup = { ...base, definitions: orderChanges.definitions(changes.definitions(compiled)) };
  return { definitions: setup.definitions,
    domains: [orderDomain(setup), bookingDomain(setup), changes.domain(setup), orderChanges.domain(setup), serviceDomain(setup), orderStatusDomain(setup), businessProvisionDomain(setup)] };
}
