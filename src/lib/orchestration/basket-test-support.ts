// Test support only: reading an order's basket from a snapshot. Never imported by runtime code.
import type { Action, Instance, Snapshot, Value } from "./contracts";

const ended = new Set<Instance["status"]>(["completed", "cancelled", "handoff", "failed"]);
/** The order's item instances (each with its own product), in the order they were created. */
export const items = (state: Snapshot) => Object.values(state.instances).filter(i => !i.checkout);
/** The one item of a single-product order. */
export const itemOf = (state: Snapshot) => items(state)[0];
/** The basket's open checkout, which holds the single review and the order. */
export const checkoutOf = (state: Snapshot) => Object.values(state.instances).find(i => i.checkout && !ended.has(i.status));
/** The items an order action submits, as the server reads them. */
export const linesOf = (action: Action) => JSON.parse(String(action.input.lines)) as Record<string, Value>[];
