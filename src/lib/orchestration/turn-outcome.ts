import type { Instance, Snapshot } from "./contracts";

/**
 * What this turn changed in the conversation's processes, read from the state before and after it: never from a
 * model. The reply is given these entries, and a sentence of the reply that says something was done (or will be)
 * names the entry that supports it (claims); a claim with no entry, or with one that does not support it, is refused
 * or reported (respond.ts). A change the customer asked for that the server did not apply has no entry here.
 */
export type TurnOutcomeEntry = { id: string; instanceId: string; definitionId: string } & (
  | { kind: "started"; status: Instance["status"] }
  | { kind: "facts_changed"; fieldIds: string[] }
  | { kind: "effect"; tool: string; status: NonNullable<Instance["action"]>["status"] }
  | { kind: "status"; status: Instance["status"] });

/** A claim of the reply: that something was done, or will happen, with the entry that supports it (null: none). */
export type ReplyClaim = { ref: string | null; kind: "done" | "will_happen" };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function turnOutcome(before: Snapshot, after: Snapshot): TurnOutcomeEntry[] {
  const entries: TurnOutcomeEntry[] = [];
  const add = (instance: Instance, entry: Record<string, unknown>) =>
    entries.push({ id: `outcome_${entries.length + 1}`, instanceId: instance.id, definitionId: instance.definitionId, ...entry } as TurnOutcomeEntry);
  for (const instance of Object.values(after.instances)) {
    const previous = before.instances[instance.id];
    // A process started in this turn carries where it already is (a staff process is handed off in the same turn).
    if (!previous) add(instance, { kind: "started", status: instance.status });
    const fieldIds = Object.keys(instance.facts).filter(id => !same(previous?.facts[id]?.value, instance.facts[id]?.value));
    if (fieldIds.length) add(instance, { kind: "facts_changed", fieldIds });
    const action = instance.action;
    if (action && (previous?.action?.id !== action.id || previous.action.status !== action.status)) add(instance, { kind: "effect", tool: action.tool, status: action.status });
    if (previous && previous.status !== instance.status) add(instance, { kind: "status", status: instance.status });
  }
  return entries;
}

/** Whether an entry supports a claim of this kind: done needs something that happened (a stored change, a succeeded or
 * simulated effect, a process that ended); will_happen needs something under way (an effect not settled yet, a handoff). */
export function supports(entry: TurnOutcomeEntry, kind: ReplyClaim["kind"]) {
  if (kind === "done") return entry.kind === "started" || entry.kind === "facts_changed"
    || entry.kind === "effect" && (entry.status === "succeeded" || entry.status === "simulated")
    || entry.kind === "status" && (entry.status === "completed" || entry.status === "cancelled");
  return entry.kind === "effect" && (entry.status === "prepared" || entry.status === "running")
    || (entry.kind === "status" || entry.kind === "started") && entry.status === "handoff";
}

/** The claims no entry of this turn supports. Shape is checked here: a malformed claim counts as unsupported. */
export function unsupportedClaims(claims: unknown, outcome: TurnOutcomeEntry[]): number {
  if (claims === undefined || claims === null) return 0;
  if (!Array.isArray(claims)) return 1;
  return claims.filter(claim => {
    const { ref, kind } = (claim ?? {}) as Record<string, unknown>;
    if (kind !== "done" && kind !== "will_happen") return true;
    const entry = typeof ref === "string" ? outcome.find(e => e.id === ref) : undefined;
    return !entry || !supports(entry, kind);
  }).length;
}
