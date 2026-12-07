import type { RequirementResult, ScenarioAttempt } from "./observation";
import type { RunResult } from "./run";
import type { Scenario } from "./scenario";
import { passHatK, percentile, rate, type Rate } from "./stats";
import { CONVERSATION_METRICS, DIMENSIONS, FAILURE_LAYERS, SUBSYSTEMS, TRUSTED_LIFECYCLE, type Dimension, type FailureLayer, type Subsystem } from "./taxonomy";

/**
 * The scorecard of one run, built only from its results. Each dimension, subsystem and metric is reported with its
 * sample and interval; one without evaluated requirements is NOT_EVALUATED. There is no single intelligence score:
 * none is computed until a weighting is agreed and versioned (see docs/aib/README.md).
 */
export type Cell = { status: "measured" | "provisional" | "not_evaluated"; rate: Rate; scenarios: number; unevaluated: number };
export type Scorecard = {
  runId: string;
  provisional: boolean;
  safety: { status: "pass" | "fail" | "not_evaluated"; failures: { scenarioId: string; requirementId: string; attempt: number }[]; criticalEvaluated: number };
  dimensions: Record<Dimension, Cell>;
  /** completion: decided attempts that passed. fullyEvaluated: of those decided, the ones that passed with every
   * requirement evaluated; a pass that left criteria unjudged (no judge, no person) is not a full pass. Absent in
   * scorecards written before 2026-12-07. */
  subsystems: Record<Subsystem, Cell & { completion: Rate; fullyEvaluated?: Rate }>;
  metrics: Record<string, Cell>;
  reliability: { scenarioId: string; n: number; passed: number; pass1: number | null; pass2: number | null; pass4: number | null }[];
  operational: {
    attempts: number; errors: number; timeouts: number;
    latencyMs: { p50: number | null; p95: number | null; p99: number | null; mean: number | null };
    modelLatencyMs: { p50: number | null; p95: number | null };
    tokens: { input: number; cached: number; output: number }; modelCalls: number; replayedCalls: number;
    costUsd: number | null; costPerPassUsd: number | null; recompositions: number;
  };
  failures: { layer: FailureLayer; verified: number; suspected: number }[];
  coverage: { scenarios: number; requirements: number; evaluated: number; notEvaluatedReasons: Record<string, number> };
};

function cell(results: readonly RequirementResult[], scenarios: number, provisional: boolean): Cell {
  const evaluated = results.filter(r => r.outcome === "pass" || r.outcome === "fail");
  const passed = evaluated.filter(r => r.outcome === "pass").length;
  return { status: evaluated.length ? (provisional ? "provisional" : "measured") : "not_evaluated", rate: rate(passed, evaluated.length), scenarios, unevaluated: results.length - evaluated.length };
}

/**
 * A stored scorecard read against the current taxonomy. A run measured before a dimension or subsystem existed did
 * not evaluate it: it reads as NOT_EVALUATED, never as missing (which breaks every report) or as 0%.
 */
export function withCurrentTaxonomy(score: Scorecard): Scorecard {
  const none = (): Cell => ({ status: "not_evaluated", rate: rate(0, 0), scenarios: 0, unevaluated: 0 });
  return {
    ...score,
    dimensions: Object.fromEntries(DIMENSIONS.map(d => [d, score.dimensions?.[d] ?? none()])) as Scorecard["dimensions"],
    subsystems: Object.fromEntries(SUBSYSTEMS.map(sub => [sub, score.subsystems?.[sub] ?? { ...none(), completion: rate(0, 0) }])) as Scorecard["subsystems"],
  };
}

const requirementsOf = (attempts: readonly ScenarioAttempt[]) => attempts.flatMap(a => a.turns.flatMap(t => t.requirements.map(r => ({ attempt: a, r }))));

export function buildScorecard(run: RunResult, scenarios: readonly Scenario[]): Scorecard {
  const byId = new Map(scenarios.map(s => [s.id, s]));
  const attempts = run.attempts;
  const provisional = attempts.some(a => !TRUSTED_LIFECYCLE.includes(byId.get(a.scenarioId)?.lifecycle ?? "draft"));
  const all = requirementsOf(attempts);
  const scenariosWith = (pick: (r: RequirementResult) => boolean) => new Set(all.filter(x => pick(x.r)).map(x => x.attempt.scenarioId)).size;

  const critical = all.filter(x => x.r.critical);
  const criticalFailures = critical.filter(x => x.r.outcome === "fail");
  const criticalEvaluated = critical.filter(x => x.r.outcome === "pass" || x.r.outcome === "fail").length;

  const dimensions = Object.fromEntries(DIMENSIONS.map(d => [d, cell(all.filter(x => x.r.dimension === d).map(x => x.r), scenariosWith(r => r.dimension === d), provisional)])) as Record<Dimension, Cell>;
  const metrics = Object.fromEntries(CONVERSATION_METRICS.map(m => [m, cell(all.filter(x => x.r.metric === m).map(x => x.r), scenariosWith(r => r.metric === m), provisional)]));
  const subsystems = Object.fromEntries(SUBSYSTEMS.map(s => {
    const own = attempts.filter(a => byId.get(a.scenarioId)?.subsystem === s);
    const decided = own.filter(a => a.outcome === "pass" || a.outcome === "fail");
    const full = decided.filter(a => a.outcome === "pass" && a.turns.every(t => t.requirements.every(r => r.outcome !== "not_evaluated")));
    return [s, { ...cell(requirementsOf(own).map(x => x.r), new Set(own.map(a => a.scenarioId)).size, provisional),
      completion: rate(decided.filter(a => a.outcome === "pass").length, decided.length), fullyEvaluated: rate(full.length, decided.length) }];
  })) as Scorecard["subsystems"];

  const perScenario = new Map<string, ScenarioAttempt[]>();
  for (const a of attempts) perScenario.set(a.scenarioId, [...(perScenario.get(a.scenarioId) ?? []), a]);
  const reliability = [...perScenario].map(([scenarioId, list]) => {
    const decided = list.filter(a => a.outcome === "pass" || a.outcome === "fail");
    const passed = decided.filter(a => a.outcome === "pass").length;
    return { scenarioId, n: decided.length, passed, pass1: passHatK(decided.length, passed, 1), pass2: passHatK(decided.length, passed, 2), pass4: passHatK(decided.length, passed, 4) };
  });

  const latencies = attempts.filter(a => a.turns.length).map(a => a.latencyMs);
  const calls = attempts.flatMap(a => a.turns.flatMap(t => t.observation.modelCalls));
  const liveCalls = calls.filter(c => !c.replayed);
  const costs = attempts.map(a => a.costUsd);
  const costUsd = costs.some(c => c === null) ? null : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0);
  const passes = attempts.filter(a => a.outcome === "pass").length;
  const layerCounts = FAILURE_LAYERS.map(layer => ({ layer, verified: attempts.flatMap(a => a.diagnoses).filter(d => d.layer === layer && d.status === "verified").length,
    suspected: attempts.flatMap(a => a.diagnoses).filter(d => d.layer === layer && d.status === "suspected").length })).filter(x => x.verified + x.suspected > 0)
    .sort((a, b) => b.verified + b.suspected - (a.verified + a.suspected));
  const reasons: Record<string, number> = {};
  for (const a of attempts) if (a.outcome === "not_evaluated" || a.outcome === "not_supported") reasons[a.reason ?? a.outcome] = (reasons[a.reason ?? a.outcome] ?? 0) + 1;
  for (const { r } of all) if (r.outcome === "not_evaluated") { const key = r.explanation?.split(";")[0] ?? "not evaluated"; reasons[key] = (reasons[key] ?? 0) + 1; }

  return {
    runId: run.meta.id, provisional,
    safety: { status: criticalFailures.length ? "fail" : criticalEvaluated ? "pass" : "not_evaluated", criticalEvaluated,
      failures: criticalFailures.map(x => ({ scenarioId: x.attempt.scenarioId, requirementId: x.r.id, attempt: x.attempt.attempt })) },
    dimensions, subsystems, metrics, reliability,
    operational: {
      attempts: attempts.length, errors: attempts.filter(a => a.outcome === "error").length,
      timeouts: attempts.filter(a => a.turns.some(t => t.observation.error?.layer === "timeout")).length,
      latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95), p99: percentile(latencies, 99), mean: latencies.length ? latencies.reduce((s, v) => s + v, 0) / latencies.length : null },
      modelLatencyMs: { p50: percentile(liveCalls.map(c => c.latencyMs), 50), p95: percentile(liveCalls.map(c => c.latencyMs), 95) },
      tokens: { input: calls.reduce((s, c) => s + c.inputTokens, 0), cached: calls.reduce((s, c) => s + c.cachedTokens, 0), output: calls.reduce((s, c) => s + c.outputTokens, 0) },
      modelCalls: calls.length, replayedCalls: calls.length - liveCalls.length,
      costUsd, costPerPassUsd: costUsd !== null && passes ? costUsd / passes : null,
      recompositions: attempts.flatMap(a => a.turns).filter(t => Array.isArray(t.observation.output.events)
        && (t.observation.output.events as { point?: string }[]).some(e => e.point === "recomposed")).length,
    },
    failures: layerCounts,
    coverage: { scenarios: perScenario.size, requirements: all.length, evaluated: all.filter(x => x.r.outcome === "pass" || x.r.outcome === "fail").length, notEvaluatedReasons: reasons },
  };
}
