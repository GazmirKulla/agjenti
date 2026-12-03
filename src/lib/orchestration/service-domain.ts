import { serviceContext } from "./service-context";
import type { DomainSetup, TurnDomain } from "./turn-domains";

/** A service the customer asks about in a process: its name and details, read by the server. */
export function serviceDomain({ versions }: DomainSetup): TurnDomain {
  const services = serviceContext(versions);
  return {
    prepare: (state, definitions, observation) => services.prepare(state, definitions, observation),
    serverFacts: (definition, instance) => services.serverFacts(definition, instance),
  };
}
