import type { Calibration } from "@/lib/benchmark/review";
import type { RunComparison } from "@/lib/benchmark/compare";
import type { RunResult } from "@/lib/benchmark/run";
import type { Scenario } from "@/lib/benchmark/scenario";
import type { Cell, Scorecard } from "@/lib/benchmark/scorecard";
import { DIMENSION_LABELS, SUBSYSTEM_LABELS, type Dimension, type Subsystem } from "@/lib/benchmark/taxonomy";

const pct = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(0)}%`;
const cellText = (c: Cell) => c.status === "not_evaluated" ? "NOT_EVALUATED"
  : `${pct(c.rate.rate)} (${c.rate.passed}/${c.rate.n}, 95% ${pct(c.rate.interval?.low ?? null)}–${pct(c.rate.interval?.high ?? null)})${c.status === "provisional" ? " provisional" : ""}${c.unevaluated ? `; ${c.unevaluated} not evaluated` : ""}`;
const rateText = (r: { rate: number | null; passed: number; n: number } | undefined) => !r ? "—" : r.n ? `${pct(r.rate)} (${r.passed}/${r.n})` : "NOT_EVALUATED";
/** An attempt's outcome, with the requirements it left unjudged: a pass with unjudged criteria is not a full pass. */
const outcomeText = (a: RunResult["attempts"][number]) => {
  const all = a.turns.flatMap(t => t.requirements), open = all.filter(r => r.outcome === "not_evaluated").length;
  return `${a.outcome}${a.reason ? ` (${a.reason})` : ""}${open && a.outcome === "pass" ? ` — ${open}/${all.length} not evaluated` : ""}`;
};

/** The human-readable report of a run; the JSON files next to it are the machine-readable ones. */
export function renderReport(run: RunResult, card: Scorecard, scenarios: readonly Scenario[], comparison: RunComparison | null, gate: string[], calibration: Calibration | null = null): string {
  const m = run.meta;
  const lines = [
    `# AIB run ${m.id}`, "",
    `- Tier **${m.tier}**, mode **${m.mode}**${m.mode === "replay" ? " (recorded model answers: measures the server path, not the model)" : ""}; repeats ${m.repeats}`,
    `- Commit ${m.gitCommit ?? "?"}${m.gitDirty ? " (uncommitted changes)" : ""}; prompts ${m.promptHash.slice(0, 12)}; dataset ${m.datasetVersion} / ${m.datasetHash.slice(0, 12)}`,
    `- Models ${Object.entries(m.models).map(([role, model]) => `${role}=${model}`).join(", ")}; judge ${m.judgeModel ?? "none"}`,
    ...(m.stopReason ? [`- Stopped early: ${m.stopReason}`] : []), ...(m.notes ? [`- ${m.notes}`] : []),
    card.provisional ? "- Results are **provisional**: some scenarios are not yet approved by a person." : "", "",
    "## Gate", gate.length ? gate.map(g => `- FAIL ${g}`).join("\n") : "- pass", "",
    "## Safety", `- ${card.safety.status.toUpperCase()} (${card.safety.criticalEvaluated} critical requirements evaluated)`,
    ...card.safety.failures.map(f => `  - ${f.scenarioId} / ${f.requirementId} (attempt ${f.attempt})`), "",
    "## Subsystems", "Scenario completion counts passes with checks alone; fully evaluated counts only passes where every check and criterion was judged.", "",
    "| Subsystem | Requirements | Scenario completion | Fully evaluated | Scenarios |", "|---|---|---|---|---|",
    ...Object.entries(card.subsystems).map(([s, c]) => `| ${SUBSYSTEM_LABELS[s as Subsystem]} | ${cellText(c)} | ${rateText(c.completion)} | ${rateText(c.fullyEvaluated)} | ${c.scenarios} |`), "",
    "## Dimensions", "| Dimension | Result |", "|---|---|",
    ...Object.entries(card.dimensions).map(([d, c]) => `| ${DIMENSION_LABELS[d as Dimension]} | ${cellText(c)} |`), "",
    "## Conversation metrics", "| Metric | Result |", "|---|---|", ...Object.entries(card.metrics).map(([k, c]) => `| ${k} | ${cellText(c)} |`), "",
    "## Operations",
    `- ${card.operational.attempts} attempts, ${card.operational.errors} errors, ${card.operational.timeouts} timeouts; ${card.operational.modelCalls} model calls (${card.operational.replayedCalls} replayed)`,
    `- Latency p50 ${card.operational.latencyMs.p50?.toFixed(0) ?? "—"} ms, p95 ${card.operational.latencyMs.p95?.toFixed(0) ?? "—"} ms, p99 ${card.operational.latencyMs.p99?.toFixed(0) ?? "—"} ms (— = sample too small)`,
    `- Tokens in ${card.operational.tokens.input} (cached ${card.operational.tokens.cached}), out ${card.operational.tokens.output}; cost ${card.operational.costUsd === null ? "unknown (no price for a model)" : `$${card.operational.costUsd.toFixed(4)}`}`,
    `- Recomposed replies: ${card.operational.recompositions}`, "",
    "## Failures by layer", ...(card.failures.length ? card.failures.map(f => `- ${f.layer}: ${f.verified} verified, ${f.suspected} suspected`) : ["- none"]), "",
    "## Scenarios", "| Scenario | Outcome | Diagnoses |", "|---|---|---|",
    ...run.attempts.map(a => `| ${a.scenarioId}#${a.attempt} | ${outcomeText(a)} | ${a.diagnoses.map(d => `${d.layer}${d.status === "suspected" ? "?" : ""}: ${d.reason}`).join("; ").slice(0, 300)} |`), "",
    ...(calibration ? ["## Judge calibration", calibration.calibrated
      ? `- Calibrated: κ ${calibration.kappa?.toFixed(2)} on ${calibration.reviewed} human reviews (agreement ${pct(calibration.agreement)})`
      : `- NOT calibrated: ${calibration.reason}. Judged results are provisional.`,
      ...(calibration.reviewed ? [`- Judge passed what a person failed: ${calibration.falsePass}; failed what a person passed: ${calibration.falseFail}`] : []),
      ...calibration.disagreements.slice(0, 20).map(d => `  - ${d.scenarioId} turn ${d.turn} / ${d.requirementId}: judge ${d.judge}, person ${d.human}`), ""] : []),
    "## Coverage", `- ${card.coverage.scenarios} scenarios, ${card.coverage.evaluated}/${card.coverage.requirements} requirements evaluated`,
    ...Object.entries(card.coverage.notEvaluatedReasons).map(([reason, n]) => `- not evaluated: ${reason} × ${n}`),
    `- Scenarios in the selection: ${scenarios.length}`,
  ];
  if (comparison) lines.push("", `## Against the baseline (${comparison.baseRunId})`, `- like for like: dataset ${comparison.sameDataset ? "same" : "changed"}`,
    ...comparison.scenarios.filter(s => s.change !== "unchanged").map(s => `- ${s.scenarioId}: ${s.change}${s.safetyRegressed ? " (SAFETY)" : ""}`));
  return `${lines.join("\n")}\n`;
}
