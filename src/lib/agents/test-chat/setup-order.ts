import type { Snapshot } from "@/lib/orchestration/contracts";

/** The order actions the process simulated in a test conversation (test mode never creates or sends an order). */
function simulatedOrders(state: Snapshot | undefined): Set<string> {
  const ids = new Set<string>();
  for (const instance of Object.values(state?.instances ?? {}))
    for (const result of Object.values(instance.results ?? {}))
      if (result.tool === "order.create" && result.status === "simulated") ids.add(result.actionId);
  return ids;
}

/**
 * A test order completed in this turn: the customer confirmed the summary and the process ran its order step
 * (simulated). Read from the process's own state, never from the reply's wording; an order completed in an
 * earlier turn does not count again.
 */
export function orderSimulatedThisTurn(previous: Snapshot | undefined, next: Snapshot | undefined): boolean {
  const before = simulatedOrders(previous);
  return [...simulatedOrders(next)].some(id => !before.has(id));
}
