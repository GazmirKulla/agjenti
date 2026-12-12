/**
 * Phase 4b: what an error during a confirmation means for the change, set by the code that knows, never read from the
 * error's text. failed: refused before anything could be written (nothing changed); expired: the confirmation's time
 * passed (nothing changed); uncertain: it may have been written. An error without one is treated as uncertain.
 */
export const EXECUTION_OUTCOMES = ["failed", "uncertain", "expired"] as const;
export type ExecutionOutcome = (typeof EXECUTION_OUTCOMES)[number];
const KEY = "executionOutcome";

export function withOutcome<E>(error: E, outcome: ExecutionOutcome): E {
  // The first, most specific code wins (an inner "failed" is not turned into an outer "uncertain").
  if (error && typeof error === "object" && !(KEY in error)) Object.defineProperty(error, KEY, { value: outcome, enumerable: false, configurable: true });
  return error;
}
export function outcomeOf(error: unknown): ExecutionOutcome | undefined {
  const value = error && typeof error === "object" ? (error as Record<string, unknown>)[KEY] : undefined;
  return (EXECUTION_OUTCOMES as readonly unknown[]).includes(value) ? value as ExecutionOutcome : undefined;
}
