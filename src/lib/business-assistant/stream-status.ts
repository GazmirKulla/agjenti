import type { StatusStage } from "./stream-protocol";
import type { TurnPhase, TurnTiming } from "./turn-timing";

/**
 * Phase 1 statuses of a streamed Assistant turn (docs/research/progressive-streaming-m0-rebase-verification.md §4–5,
 * approved 2026-12-16): a decorator of the request's own `TurnTiming`, built by the route for a streamed request only.
 * It adds no hook, store or timer: a status is emitted when the turn enters a phase it already measures.
 *
 * Codes only. A status says which kind of step started, never what it read, asked or produced.
 */

/** Phases whose start is a status. A phase not listed (allowance, materials, title, persist, billing…) keeps the last one. */
const STARTS: Partial<Record<TurnPhase, StatusStage>> = {
  chart_intent: "chart",
  chart: "chart",
  relation: "relation",
  prior_plan: "prior_plan",
  context: "context",
  planner_model: "model",
  reader: "search",
  configuration_review: "proposal",
  configuration_execute: "proposal",
};

export type ObservedTiming = TurnTiming & {
  /** After the terminal event: later phases emit nothing (the measurement itself goes on). */
  close(): void;
};

/**
 * `emit` is called with a stage when its phase starts, and with `begun` once, when `begin` ended without throwing: the
 * request is then durably recorded (D1). That is also true of a resend of a recorded request, which then ends with
 * today's 409 or recovered answer. `emit` may throw; that never reaches the turn. Measuring is delegated unchanged.
 */
export function observedTiming(timing: TurnTiming, emit: (stage: StatusStage) => void): ObservedTiming {
  let closed = false, begun = false;
  const send = (stage: StatusStage) => {
    if (closed) return;
    try { emit(stage); } catch { /* A status never affects the turn. */ }
  };
  return {
    measure(phase, work) {
      const stage = STARTS[phase];
      if (stage) send(stage);
      const measured = timing.measure(phase, work);
      if (phase !== "begin") return measured;
      return measured.then(value => {
        if (!begun) { begun = true; send("begun"); }
        return value;
      });
    },
    planner: usage => timing.planner(usage),
    repair: () => timing.repair(),
    summary: outcome => timing.summary(outcome),
    close() { closed = true; },
  };
}
