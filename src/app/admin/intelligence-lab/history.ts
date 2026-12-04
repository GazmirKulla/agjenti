import type { RunResult } from "@/lib/benchmark/run";
import { pairedSamples } from "./presentation";
import { scenarioHash, type Scenario } from "@/lib/benchmark/scenario";
import { listScenarioOutcomes, type RunSummary, type ScenarioOutcomeRow } from "@/lib/benchmark/store";
import type { Outcome } from "@/lib/benchmark/taxonomy";
import { stored } from "./shared";

export type ScenarioReading = { run: RunSummary; outcome: Outcome; hash: string; attempt: number; repeats: number };

export function indexHistory(runs: RunSummary[], outcomes: ScenarioOutcomeRow[]) {
  const byRun = new Map(runs.map((run, index) => [run.id, { run, index }]));
  const byScenario = new Map<string, Map<string, ScenarioOutcomeRow[]>>();
  for (const row of outcomes) {
    if (!byRun.has(row.runId)) continue;
    const groups = byScenario.get(row.scenarioId) ?? new Map<string, ScenarioOutcomeRow[]>();
    const key = JSON.stringify([row.runId, row.scenarioHash]);
    const attempts = groups.get(key) ?? [];
    attempts.push(row);
    groups.set(key, attempts);
    byScenario.set(row.scenarioId, groups);
  }
  return new Map([...byScenario].map(([id, groups]) => [id, [...groups.values()].map(attempts => {
    const evidence = [...attempts].sort((a, b) => a.attempt - b.attempt);
    const row = evidence.find(a => a.outcome === "fail") ?? evidence.find(a => a.outcome === "error") ?? evidence.find(a => a.outcome === "pass") ?? evidence[0];
    return { ...byRun.get(row.runId)!, hash: row.scenarioHash, attempt: row.attempt, outcome: row.outcome, repeats: attempts.length };
  }).sort((a, b) => a.index - b.index || a.attempt - b.attempt)]));
}

export async function readHistory(runs: RunSummary[]) {
  return stored(async () => indexHistory(runs, await listScenarioOutcomes(runs.map(r => r.id))));
}

export function currentReadings(scenario: Scenario, readings: ScenarioReading[]) {
  const hash = scenarioHash(scenario);
  const current = readings.filter(r => r.hash === hash);
  return { live: current.find(r => r.run.mode !== "replay"), replay: current.find(r => r.run.mode === "replay") };
}

export const REGRESSION_GROUPS = [
  ["new", "Dështime të reja"], ["open", "Dështime të mëparshme"], ["recovered", "Rikuperime të verifikuara"],
  ["passing", "Kalime të qëndrueshme"], ["unverified", "Pa vlerësim të krahasueshëm"],
] as const;

type RegressionGroup = typeof REGRESSION_GROUPS[number][0];

export function regressionAssessment(scenario: Scenario, readings: ScenarioReading[]): { group: RegressionGroup; candidate?: [ScenarioReading, ScenarioReading] } {
  const hash = scenarioHash(scenario);
  const live = readings.filter(r => r.hash === hash && r.run.mode !== "replay");
  const latest = live[0];
  if (!latest || (latest.outcome !== "pass" && latest.outcome !== "fail")) return { group: "unverified" };
  const config = (r: ScenarioReading) => JSON.stringify([r.run.mode, r.run.tier, r.run.judgeModel, r.run.rubricVersion, r.run.taxonomyVersion, r.run.repeats, r.repeats]);
  const comparable = (r: ScenarioReading) => r.run.status === "completed" && !r.run.stopReason && r.repeats === r.run.repeats && Boolean(r.run.rubricVersion && r.run.taxonomyVersion);
  const previous = comparable(latest) ? live.slice(1).find(r => comparable(r) && config(r) === config(latest) && (r.outcome === "pass" || r.outcome === "fail")) : undefined;
  if (latest.outcome === "fail") return { group: previous?.outcome === "pass" ? "new" : "open" };
  if (previous?.outcome === "fail") return { group: "open", candidate: [previous, latest] };
  if (!previous && live.some(r => r.outcome === "fail")) return { group: "open" };
  return { group: previous?.outcome === "pass" ? "passing" : "unverified" };
}

export function verifiedRecovery(scenarioId: string, base: RunResult, candidate: RunResult) {
  if (base.meta.mode === "replay" || base.meta.mode !== candidate.meta.mode) return false;
  const restrict = (run: RunResult) => ({ ...run, attempts: run.attempts.filter(a => a.scenarioId === scenarioId) });
  const before = restrict(base);
  const after = restrict(candidate);
  if (before.attempts.length !== base.meta.repeats || after.attempts.length !== candidate.meta.repeats
    || after.attempts.some(a => a.outcome !== "pass")) return false;
  const failed = before.attempts.reduce((n, a) => n + a.turns.flatMap(t => t.requirements).filter(r => r.outcome === "fail").length, 0);
  const repaired = pairedSamples(before, after).requirements.filter(r => !r.base && r.head).length;
  return failed > 0 && repaired === failed;
}
