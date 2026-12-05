import type { ScenarioAttempt } from "@/lib/benchmark/observation";
import type { RunResult } from "@/lib/benchmark/run";
import type { Scorecard } from "@/lib/benchmark/scorecard";
import type { RunSummary } from "@/lib/benchmark/store";
import type { Dimension, Outcome } from "@/lib/benchmark/taxonomy";
import { rate } from "@/lib/benchmark/stats";

export const ROOT = "/admin/intelligence-lab";
export const runHref = (id: string) => `${ROOT}/runs/${encodeURIComponent(id)}`;
export const scenarioHref = (id: string, run?: string) => `${ROOT}/scenarios?${new URLSearchParams({ id, ...(run ? { run } : {}) })}`;
export const attemptAnchor = (id: string, attempt: number) => `evidence-${id}-${attempt}`;

const percent = new Intl.NumberFormat("sq-AL", { style: "percent", maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat("sq-AL", { maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("sq-AL");
const dollars = new Intl.NumberFormat("sq-AL", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
export const number = (value: number) => integer.format(value);
export const pct = (value: number | null) => value === null ? "Pa matur" : percent.format(value);
export const usd = (value: number | null) => value === null ? "E panjohur" : dollars.format(value);
export const latency = (value: number | null) => value === null ? "Pa matur" : `${decimal.format(value / 1000)} s`;
export const points = (delta: number) => `${delta > 0 ? "+" : ""}${decimal.format(delta * 100)} pp`;

export function totals(score: Scorecard) {
  const cells = Object.values(score.dimensions);
  const passed = cells.reduce((sum, cell) => sum + cell.rate.passed, 0);
  const evaluated = cells.reduce((sum, cell) => sum + cell.rate.n, 0);
  const decided = score.reliability.reduce((sum, item) => sum + item.n, 0);
  const scenarioPassed = score.reliability.reduce((sum, item) => sum + item.passed, 0);
  return { requirements: evaluated === score.coverage.evaluated ? rate(passed, evaluated) : rate(0, 0), scenarios: rate(scenarioPassed, decided) };
}

export function attemptCounts(score: Scorecard) {
  const { scenarios } = totals(score);
  const { attempts, errors } = score.operational;
  return { pass: scenarios.passed, fail: scenarios.n - scenarios.passed, errors, skipped: Math.max(0, attempts - scenarios.n - errors) };
}

export function overallGate(score: Scorecard, failures: readonly string[], complete: boolean): { state: Outcome; label: string } {
  if (score.safety.status === "fail" || failures.length) return { state: "fail", label: "Dështoi" };
  if (score.operational.errors) return { state: "error", label: "Me gabime" };
  if (!complete || score.safety.status === "not_evaluated") return { state: "not_evaluated", label: "Pa përfundim" };
  return { state: "not_evaluated", label: "I pakonfirmuar" };
}

export function isMeasuredRun(run: Pick<RunSummary, "mode" | "status" | "scorecard" | "stopReason">) {
  return run.mode !== "replay" && run.status === "completed" && !run.stopReason && run.scorecard.coverage.evaluated > 0;
}

type ComparisonRun = Pick<RunSummary, "id" | "createdAt" | "mode" | "tier" | "datasetHash" | "judgeModel" | "rubricVersion" | "taxonomyVersion" | "repeats" | "status" | "stopReason">;

export function compatibility(base: ComparisonRun, head: ComparisonRun) {
  const reasons: string[] = [];
  if (base.id === head.id) reasons.push("Është zgjedhur i njëjti ekzekutim.");
  if (base.mode !== head.mode) reasons.push("Mënyra e ekzekutimit ndryshon.");
  if (base.tier !== head.tier) reasons.push("Niveli i ekzekutimit ndryshon.");
  if (!base.datasetHash || base.datasetHash !== head.datasetHash) reasons.push("Përmbajtja e mostrës ndryshon ose mungon.");
  if (base.judgeModel !== head.judgeModel) reasons.push("Modeli gjykues ndryshon.");
  if (!base.rubricVersion || !base.taxonomyVersion || base.rubricVersion !== head.rubricVersion || base.taxonomyVersion !== head.taxonomyVersion) reasons.push("Rubrika ose taksonomia ndryshon.");
  if (base.repeats !== head.repeats) reasons.push("Numri i përsëritjeve ndryshon.");
  if ([base, head].some(m => m.status !== "completed" || m.stopReason)) reasons.push("Të paktën një ekzekutim ka mbetur i paplotë.");
  return reasons;
}

export function previousComparableRun(current: ComparisonRun, newestFirst: readonly RunSummary[]) {
  const started = Date.parse(current.createdAt);
  return newestFirst.find(run => Date.parse(run.createdAt) < started && !compatibility(run, current).length);
}

type RunWithScorecard = { run: RunResult; scorecard: Scorecard };
export function comparisonReasons(base: RunWithScorecard, head: RunWithScorecard) {
  const reasons = compatibility(base.run.meta, head.run.meta);
  if ([base, head].some(item => item.run.attempts.length !== item.scorecard.operational.attempts)) reasons.push("Evidenca e përpjekjeve është e paplotë.");
  return reasons;
}

const decided = (outcome: Outcome) => outcome === "pass" || outcome === "fail";
export function sameAttempt(a: Pick<ScenarioAttempt, "scenarioId" | "scenarioHash" | "attempt">) {
  return JSON.stringify([a.scenarioId, a.scenarioHash, a.attempt]);
}

export function pairedSamples(base: RunResult, head: RunResult) {
  const byAttempt = new Map(head.attempts.map(a => [sameAttempt(a), a]));
  const scenarios: [ScenarioAttempt, ScenarioAttempt][] = [];
  const requirements: {
    id: string; attempt: number; turn: number; critical: boolean;
    dimension: Dimension; scenarioId: string; base: boolean; head: boolean;
  }[] = [];
  for (const b of base.attempts) {
    const h = byAttempt.get(sameAttempt(b));
    if (!h || !decided(b.outcome) || !decided(h.outcome)) continue;
    scenarios.push([b, h]);
    const turns = new Map(h.turns.map(t => [t.index, t]));
    for (const turn of b.turns) {
      const other = new Map(turns.get(turn.index)?.requirements.map(r => [r.id, r]));
      for (const r of turn.requirements) {
        const match = other.get(r.id);
        if (!match || r.by !== match.by || r.kind !== match.kind || r.critical !== match.critical || r.dimension !== match.dimension || !decided(r.outcome) || !decided(match.outcome)) continue;
        requirements.push({
          id: r.id, attempt: b.attempt, turn: turn.index, critical: r.critical,
          scenarioId: b.scenarioId, dimension: r.dimension as Dimension, base: r.outcome === "pass", head: match.outcome === "pass",
        });
      }
    }
  }
  return { scenarios, requirements };
}
