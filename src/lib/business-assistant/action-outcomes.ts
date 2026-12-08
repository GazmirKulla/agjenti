import { createHash } from "node:crypto";

/**
 * Phase 5: the outcome of an executed proactive action (docs/audits/proactive-5-outcomes.md), judged by code from
 * stored facts only. No model reads anything here. Four questions are answered apart, each with its own unknown:
 *   execution — did the coordinator's receipt confirm the operation ran?
 *   effect    — does what the action set still stand (record unchanged since, conversation still paused)?
 *   situation — did the source's own measure change: the finding not seen again in a later covered discovery run,
 *               the follow-up episode resolved by the monitor's evidence?
 *   verdict   — what can be said, and whether the observation is sufficient to say it.
 * "improved" means the situation resolved after the action, never that the action caused it ("correlation_only").
 */
export const OUTCOME_EVALUATOR = "action-outcome-1";
/** A reading's situation still open this long after the action counts as unchanged; earlier it is still pending. */
export const MIN_DAYS_UNCHANGED = 3;
/** After this, an action is no longer observed; what could not be measured by then stays inconclusive. */
export const OBSERVATION_DAYS = 28;
/** A record written within this of the execution is the action's own write (app and database clocks differ). */
const CLOCK_TOLERANCE_MS = 60_000;
const DAY = 86_400_000;

export const EXECUTIONS = ["confirmed", "uncertain", "missing"] as const;
export const EFFECTS = ["persisted", "changed", "removed", "unknown", "not_checked"] as const;
export const SITUATIONS = ["resolved", "persisting", "not_observed", "not_observable", "not_checked"] as const;
export const VERDICTS = ["improved", "no_change", "pending", "inconclusive", "execution_uncertain", "not_measurable"] as const;
export type Execution = (typeof EXECUTIONS)[number];
export type Effect = (typeof EFFECTS)[number];
export type Situation = (typeof SITUATIONS)[number];
export type Verdict = (typeof VERDICTS)[number];

export type OutcomeFacts = {
  action: { state: string; operation: string; sourceKind: "finding" | "reading" | "learning"; executedAt: string | null; decidedAt: string | null };
  /** The coordinator's receipt for the action's request id; null when there is none. */
  receipt: { state: string; operation: string } | null;
  /** The record the operation wrote; null when the action names none the server can read. */
  target: { exists: boolean; updatedAt: string | null; status: string | null } | null;
  /** For a finding source: whether it still exists, and the last discovery run that observed it. */
  finding: { lastRunId: string } | null;
  /** The business's discovery runs that finished, any order. */
  runs: { id: string; status: string; finishedAt: string | null }[];
  /** For a reading source: the monitor's episodes of the same situation (one per owner who follows it). */
  episodes: { observedAt: string; resolvedAt: string | null; stoppedAt: string | null }[];
};
export type Coverage = { days: number; coveredRuns: number; uncoveredRuns: number; episodes: number; openEpisodes: number };
export type Evaluation = { execution: Execution; effect: Effect; situation: Situation; verdict: Verdict; sufficient: boolean;
  coverage: Coverage; reasons: string[]; signature: string };

const after = (at: string | null | undefined, since: number) => !!at && Date.parse(at) > since;

/** Pure. `now` in ms. */
export function evaluateOutcome(facts: OutcomeFacts, now: number): Evaluation {
  const reasons: string[] = [];
  const at = facts.action.executedAt ?? facts.action.decidedAt;
  const since = at ? Date.parse(at) : now;
  const days = Math.max(0, Math.floor((now - since) / DAY));
  const closed = days >= OBSERVATION_DAYS;

  // Execution: the receipt is the only proof; the action's own state is what the service believed.
  const receiptMatches = facts.receipt?.operation === facts.action.operation;
  const execution: Execution = facts.receipt?.state === "completed" && receiptMatches ? "confirmed"
    : facts.receipt ? "uncertain" : "missing";
  if (facts.receipt && !receiptMatches) reasons.push("receipt_operation_mismatch");
  if (execution === "missing") reasons.push("receipt_missing");
  if (execution === "confirmed" && facts.action.state === "uncertain") reasons.push("receipt_completed_after_uncertain");

  // Effect: whether what the action set still stands, from the record's own state.
  let effect: Effect = "not_checked";
  if (execution === "confirmed") {
    if (!facts.target) { effect = "unknown"; reasons.push("target_unknown"); }
    else if (!facts.target.exists) effect = "removed";
    else if (facts.action.operation === "conversation.pause") effect = facts.target.status === "paused" ? "persisted" : "changed";
    else effect = facts.target.updatedAt && Date.parse(facts.target.updatedAt) > since + CLOCK_TOLERANCE_MS ? "changed" : "persisted";
    if (effect === "changed" || effect === "removed") reasons.push("effect_" + effect + "_since");
  }

  // Situation: the source's own measure, after the action.
  let situation: Situation = "not_checked";
  const coverage: Coverage = { days, coveredRuns: 0, uncoveredRuns: 0, episodes: facts.episodes.length, openEpisodes: 0 };
  if (execution === "confirmed" && facts.action.sourceKind === "finding") {
    const later = facts.runs.filter(r => after(r.finishedAt, since));
    const covered = later.filter(r => r.status === "findings" || r.status === "none");
    coverage.coveredRuns = covered.length;
    coverage.uncoveredRuns = later.filter(r => r.status === "unobserved" || r.status === "failed").length;
    if (!facts.finding) { situation = "not_observable"; reasons.push("finding_removed"); }
    else if (covered.some(r => r.id === facts.finding!.lastRunId)) situation = "persisting";
    else if (covered.length) situation = "resolved";
    else { situation = "not_observed"; reasons.push(coverage.uncoveredRuns ? "runs_without_coverage" : "no_run_since"); }
  } else if (execution === "confirmed") {
    const open = facts.episodes.filter(e => !e.resolvedAt && !e.stoppedAt);
    coverage.openEpisodes = open.length;
    if (!facts.episodes.length) { situation = "not_observable"; reasons.push("no_episode"); }
    else if (facts.episodes.some(e => after(e.resolvedAt, since))) situation = "resolved";
    else if (open.length) situation = "persisting";
    else if (facts.episodes.some(e => e.resolvedAt)) { situation = "resolved"; reasons.push("resolved_before_action"); }
    else { situation = "not_observable"; reasons.push("monitoring_stopped"); }
  }

  let verdict: Verdict;
  let sufficient = false;
  if (execution !== "confirmed") { verdict = "execution_uncertain"; sufficient = true; }
  else if (situation === "resolved" && reasons.includes("resolved_before_action")) { verdict = "inconclusive"; sufficient = true; }
  else if (situation === "resolved") { verdict = "improved"; sufficient = true; reasons.push("correlation_only"); }
  else if (situation === "persisting" && (facts.action.sourceKind === "finding" || days >= MIN_DAYS_UNCHANGED)) { verdict = "no_change"; sufficient = true; }
  else if (situation === "not_observable") { verdict = "not_measurable"; sufficient = true; }
  else if (closed) { verdict = "inconclusive"; sufficient = true; reasons.push("observation_window_closed"); }
  else { verdict = "pending"; reasons.push("awaiting_observation"); }

  const material = { execution, effect, situation, verdict, sufficient, reasons: [...reasons].sort(),
    coverage: { coveredRuns: coverage.coveredRuns, uncoveredRuns: coverage.uncoveredRuns, episodes: coverage.episodes, openEpisodes: coverage.openEpisodes } };
  // The signature leaves out the days, so a day passing records nothing new; a change in any finding does.
  return { ...material, coverage, signature: createHash("sha256").update(JSON.stringify([OUTCOME_EVALUATOR, material])).digest("hex") };
}

/** Whether an action is still observed: executed (or uncertain) and within the window. */
export const stillObserved = (executedAt: string | null, now: number) => !!executedAt && now - Date.parse(executedAt) < (OBSERVATION_DAYS + 1) * DAY;
