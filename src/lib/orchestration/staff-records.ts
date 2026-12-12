/**
 * What the business's staff recorded by hand in a conversation (an order, a booking), for the agent's own processes
 * there. A record of the staff has no link to the agent's process, so the server cannot tell whether it is the same
 * request: it never closes the process and never acts on its own. It shows the record at the process's review and
 * accepts only an agreement given to a review that showed it (transition.ts, confirm step). Barriera, 2026-12-12: a
 * paused order resumed after the staff took the conversation could otherwise be placed a second time.
 */
import type { Instance, ProcessDefinition } from "./contracts";

export type StaffRecord = { kind: "order" | "booking"; id: string; createdAt: number; summary: string };

/** The effects a staff record of each kind may duplicate. */
export const RECORD_KIND: Readonly<Record<string, StaffRecord["kind"]>> = { "order.create": "order", "booking.create": "booking" };

/** The staff records a confirm step must show: those of the kind its effect creates, made since the process started. */
export function staffRecordsFor(records: readonly StaffRecord[] | undefined, definition: ProcessDefinition, instance: Instance, stepId: string) {
  if (!records?.length) return [];
  const confirm = definition.steps.find(step => step.id === stepId);
  // The effect the agreement leads to, through the steps that only prepare it (resolve, inform, message).
  let next = confirm?.kind === "confirm" ? definition.steps.find(step => step.id === confirm.yes) : undefined;
  for (let hops = 0; next && "next" in next && next.kind !== "effect" && hops < 8; hops++) {
    const after: string = next.next;
    next = definition.steps.find(step => step.id === after);
  }
  const kind = next?.kind === "effect" ? RECORD_KIND[next.tool] : undefined;
  if (!kind) return [];
  // An instance from before startedAt existed is compared with every record of the conversation: shown, never hidden.
  return records.filter(record => record.kind === kind && (instance.startedAt === undefined || record.createdAt >= instance.startedAt));
}

/**
 * The staff's records the approved review did not show: made since the process started, of the kind its effect
 * creates. Checked again right before the effect is dispatched, since a person may record one between the agent's turn
 * and the dispatch. An approval from before this check existed (no staffSince) is not compared.
 */
export function unseenStaffRecords(records: readonly StaffRecord[], tool: string, approval: { staffRecords?: string[]; staffSince?: number } | undefined) {
  const kind = RECORD_KIND[tool];
  if (!kind || approval?.staffSince === undefined) return [];
  return records.filter(record => record.kind === kind && record.createdAt >= approval.staffSince! && !approval.staffRecords?.includes(record.id));
}
