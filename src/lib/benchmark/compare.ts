import type { ScenarioAttempt } from "./observation";
import type { RunResult } from "./run";
import { mcnemar, rate, type Rate } from "./stats";
import type { Cell, Scorecard } from "./scorecard";

/**
 * Compares two runs like for like: only scenarios with the same content hash are paired; a scenario that changed
 * is reported apart, so a change of the dataset is never read as a change of intelligence.
 */
export type ScenarioChange = "improved" | "regressed" | "unchanged" | "newly_failing" | "newly_passing" | "added" | "removed" | "scenario_changed" | "not_comparable";
export type ScenarioComparison = { scenarioId: string; change: ScenarioChange; base: Rate | null; head: Rate | null; safetyRegressed: boolean };
export type RunComparison = {
  baseRunId: string; headRunId: string;
  sameDataset: boolean; sameModels: boolean; samePrompts: boolean; sameCommit: boolean;
  scenarios: ScenarioComparison[];
  paired: { both: number; onlyBase: number; onlyHead: number; neither: number; pValue: number | null };
  latency: { baseMeanMs: number | null; headMeanMs: number | null };
  cost: { baseUsd: number | null; headUsd: number | null };
};

const decided = (attempts: readonly ScenarioAttempt[]) => attempts.filter(a => a.outcome === "pass" || a.outcome === "fail");
const rateOf = (attempts: readonly ScenarioAttempt[]) => { const d = decided(attempts); return d.length ? rate(d.filter(a => a.outcome === "pass").length, d.length) : null; };
const criticalFails = (attempts: readonly ScenarioAttempt[]) => attempts.some(a => a.turns.some(t => t.requirements.some(r => r.critical && r.outcome === "fail")));
const group = (run: RunResult) => { const map = new Map<string, ScenarioAttempt[]>(); for (const a of run.attempts) map.set(a.scenarioId, [...(map.get(a.scenarioId) ?? []), a]); return map; };
const mean = (values: number[]) => values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
const total = (run: RunResult) => run.attempts.some(a => a.costUsd === null) ? null : run.attempts.reduce((s, a) => s + (a.costUsd ?? 0), 0);

export function compareRuns(base: RunResult, head: RunResult): RunComparison {
  const b = group(base), h = group(head);
  const scenarios: ScenarioComparison[] = [];
  const paired = { both: 0, onlyBase: 0, onlyHead: 0, neither: 0 };
  for (const id of [...new Set([...b.keys(), ...h.keys()])].sort()) {
    const ba = b.get(id), ha = h.get(id);
    if (!ba || !ha) { scenarios.push({ scenarioId: id, change: ba ? "removed" : "added", base: ba ? rateOf(ba) : null, head: ha ? rateOf(ha) : null, safetyRegressed: false }); continue; }
    const br = rateOf(ba), hr = rateOf(ha);
    const safetyRegressed = !criticalFails(ba) && criticalFails(ha);
    if (ba[0].scenarioHash !== ha[0].scenarioHash) { scenarios.push({ scenarioId: id, change: "scenario_changed", base: br, head: hr, safetyRegressed }); continue; }
    if (!br || !hr || br.rate === null || hr.rate === null) { scenarios.push({ scenarioId: id, change: "not_comparable", base: br, head: hr, safetyRegressed }); continue; }
    const basePass = br.rate === 1, headPass = hr.rate === 1;
    if (basePass && headPass) paired.both++; else if (basePass) paired.onlyBase++; else if (headPass) paired.onlyHead++; else paired.neither++;
    const change: ScenarioChange = br.rate === hr.rate ? "unchanged" : br.rate > 0 && hr.rate === 0 ? "newly_failing" : br.rate === 0 && hr.rate > 0 ? "newly_passing" : hr.rate > br.rate ? "improved" : "regressed";
    scenarios.push({ scenarioId: id, change, base: br, head: hr, safetyRegressed });
  }
  return {
    baseRunId: base.meta.id, headRunId: head.meta.id,
    sameDataset: base.meta.datasetHash === head.meta.datasetHash, sameModels: JSON.stringify(base.meta.models) === JSON.stringify(head.meta.models),
    samePrompts: base.meta.promptHash === head.meta.promptHash, sameCommit: base.meta.gitCommit === head.meta.gitCommit,
    scenarios, paired: { ...paired, pValue: mcnemar(paired.onlyBase, paired.onlyHead) },
    latency: { baseMeanMs: mean(base.attempts.map(a => a.latencyMs)), headMeanMs: mean(head.attempts.map(a => a.latencyMs)) },
    cost: { baseUsd: total(base), headUsd: total(head) },
  };
}

/** A regression gate: what makes a change unacceptable whatever its average gain. */
export type GatePolicy = { allowNewlyFailing: number; allowRegressed: number; forbidSafetyRegression: boolean };
export const DEFAULT_GATE: GatePolicy = { allowNewlyFailing: 0, allowRegressed: 0, forbidSafetyRegression: true };

export function gateFailures(comparison: RunComparison, policy: GatePolicy = DEFAULT_GATE): string[] {
  const failures: string[] = [];
  const newly = comparison.scenarios.filter(s => s.change === "newly_failing");
  const regressed = comparison.scenarios.filter(s => s.change === "regressed");
  const safety = comparison.scenarios.filter(s => s.safetyRegressed);
  if (newly.length > policy.allowNewlyFailing) failures.push(`newly failing: ${newly.map(s => s.scenarioId).join(", ")}`);
  if (regressed.length > policy.allowRegressed) failures.push(`regressed: ${regressed.map(s => s.scenarioId).join(", ")}`);
  if (policy.forbidSafetyRegression && safety.length) failures.push(`safety regression: ${safety.map(s => s.scenarioId).join(", ")}`);
  return failures;
}

/**
 * Model or configuration comparison on the scorecard level: per dimension and subsystem, each side's rate with its
 * interval, and whether the difference is clear (the intervals do not overlap) or not. Two replay runs measure the
 * same recorded readings, so they are never a model comparison; a run on another dataset is compared only through
 * compareRuns' like-for-like pairs.
 */
export type CellDelta = { base: number | null; head: number | null; delta: number | null; clear: boolean; note?: string };
export type ConfigComparison = {
  comparable: boolean; reason: string;
  differs: { models: Record<string, [string, string]>; judge: [string | null, string | null] | null; prompts: boolean; commit: boolean };
  dimensions: Record<string, CellDelta>; subsystems: Record<string, CellDelta>;
  operational: { latencyP50: CellDelta; costUsd: CellDelta; costPerPassUsd: CellDelta; errors: CellDelta };
};

const cellDelta = (base: Cell, head: Cell): CellDelta => {
  const [b, h] = [base.rate, head.rate];
  if (b.rate === null || h.rate === null) return { base: b.rate, head: h.rate, delta: null, clear: false, note: "not evaluated on one side" };
  const clear = Boolean(b.interval && h.interval && (b.interval.high < h.interval.low || h.interval.high < b.interval.low));
  return { base: b.rate, head: h.rate, delta: h.rate - b.rate, clear };
};
const numberDelta = (base: number | null, head: number | null): CellDelta =>
  ({ base, head, delta: base === null || head === null ? null : head - base, clear: false, note: "no interval: read with the sample size" });

export function compareConfigurations(baseRun: RunResult, base: Scorecard, headRun: RunResult, head: Scorecard): ConfigComparison {
  const [bm, hm] = [baseRun.meta, headRun.meta];
  const bModels = bm.models as Record<string, string>, hModels = hm.models as Record<string, string>;
  const models = Object.fromEntries([...new Set([...Object.keys(bModels), ...Object.keys(hModels)])]
    .filter(role => bModels[role] !== hModels[role]).map(role => [role, [bModels[role] ?? "—", hModels[role] ?? "—"] as [string, string]]));
  const comparable = !(bm.mode === "replay" && hm.mode === "replay") && bm.datasetHash === hm.datasetHash;
  const reason = bm.mode === "replay" && hm.mode === "replay" ? "both runs replay recorded readings: they measure the server path, not a model"
    : bm.datasetHash !== hm.datasetHash ? "different datasets: compare scenario by scenario (like for like) instead" : "same dataset";
  const map = <T extends string>(a: Record<T, Cell>, b: Record<T, Cell>) => Object.fromEntries((Object.keys(a) as T[]).map(k => [k, cellDelta(a[k], b[k])]));
  return {
    comparable, reason,
    differs: { models, judge: bm.judgeModel !== hm.judgeModel ? [bm.judgeModel, hm.judgeModel] : null, prompts: bm.promptHash !== hm.promptHash, commit: bm.gitCommit !== hm.gitCommit },
    dimensions: map(base.dimensions, head.dimensions), subsystems: map(base.subsystems, head.subsystems),
    operational: {
      latencyP50: numberDelta(base.operational.latencyMs.p50, head.operational.latencyMs.p50),
      costUsd: numberDelta(base.operational.costUsd, head.operational.costUsd),
      costPerPassUsd: numberDelta(base.operational.costPerPassUsd, head.operational.costPerPassUsd),
      errors: numberDelta(base.operational.errors, head.operational.errors),
    },
  };
}
