import { evaluateChecks } from "./checks";
import { diagnose } from "./diagnosis";
import type { ScenarioAttempt, TurnResult } from "./observation";
import type { RunResult } from "./run";
import { scenarioHash, type Scenario } from "./scenario";
import type { Outcome } from "./taxonomy";

/** An attempt's outcome from its turns: an infrastructure error is the benchmark's, else any failure, else any pass. */
export function attemptOutcome(turns: readonly TurnResult[]): Outcome {
  if (turns.some(turn => turn.observation.error?.layer === "infrastructure")) return "error";
  const requirements = turns.flatMap(turn => turn.requirements);
  return requirements.some(r => r.outcome === "fail") ? "fail" : requirements.some(r => r.outcome === "pass") ? "pass" : "not_evaluated";
}

/**
 * A stored or uploaded run, with every deterministic check evaluated again from the observations it holds, against
 * the repository's scenario of the same content hash; outcomes and diagnoses follow. What a run file says about its
 * own checks is never what is counted. Judge and human outcomes are kept (they cannot be recomputed without a
 * model or a person). An attempt whose scenario is not in this repository version is kept as it is and listed.
 */
export function recountRun(run: RunResult, scenarios: readonly Scenario[]): { run: RunResult; recounted: number; unmatched: string[]; changed: string[] } {
  const byId = new Map(scenarios.map(s => [s.id, s]));
  const unmatched = new Set<string>(), changed: string[] = [];
  let recounted = 0;
  const attempts = run.attempts.map((attempt): ScenarioAttempt => {
    const scenario = byId.get(attempt.scenarioId);
    if (!scenario || scenarioHash(scenario) !== attempt.scenarioHash) { unmatched.add(attempt.scenarioId); return attempt; }
    recounted++;
    const turns = attempt.turns.map((turn): TurnResult => {
      const checks = scenario.turns[turn.index]?.checks ?? [];
      // A turn the runner did not reach (an earlier turn failed) keeps its "not evaluated" checks.
      const reached = turn.requirements.some(r => r.kind === "check" && r.outcome !== "not_evaluated") || !turn.requirements.some(r => r.kind === "check");
      if (!reached) return turn;
      return { ...turn, requirements: [...evaluateChecks(checks, turn.observation), ...turn.requirements.filter(r => r.kind !== "check")] };
    });
    const outcome = attemptOutcome(turns);
    if (outcome !== attempt.outcome) changed.push(`${attempt.scenarioId}#${attempt.attempt}: ${attempt.outcome} → ${outcome}`);
    return { ...attempt, turns, outcome, diagnoses: diagnose(turns) };
  });
  return { run: { ...run, attempts }, recounted, unmatched: [...unmatched], changed };
}
