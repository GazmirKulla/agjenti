/**
 * Human review material from judged AIB runs (free; reads run files and the dataset only).
 *   AIB_REVIEW_RUNS=<run dir>[,<run dir>] AIB_REVIEW_OUT=<file.json> yarn vitest run --config benchmark/vitest.config.ts benchmark/research/review-items.aib.ts
 * One item per judged requirement: the scenario and its context (setup and the turns up to the judged one), the
 * expected behaviour (the criterion), the actual output, the judge's decision, evidence and explanation (shown to the
 * reviewer only after their own decision), and empty human fields. build-review-pack.py turns items into one HTML page.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { loadDataset } from "@/lib/benchmark/dataset";
import { scenarioHash } from "@/lib/benchmark/scenario";

type Requirement = { id: string; by: string; outcome: string; critical?: boolean; evidence?: string; explanation?: string; confidence?: number };
type Run = { meta: { id: string; judgeModel: string | null; models: Record<string, string> };
  attempts: { scenarioId: string; scenarioHash: string; attempt: number; turns: { index: number; observation: { text?: string; output?: unknown }; requirements: Requirement[] }[] }[] };

it.skipIf(!process.env.AIB_REVIEW_RUNS)("review items", () => {
  const scenarios = new Map(loadDataset().map(s => [s.id, s]));
  const items = [];
  let stale = 0;
  for (const dir of process.env.AIB_REVIEW_RUNS!.split(",")) {
    const run = JSON.parse(readFileSync(path.join(dir.trim(), "run.json"), "utf8")) as Run;
    for (const a of run.attempts) {
      const scenario = scenarios.get(a.scenarioId);
      // A scenario changed since the run: its criteria may not be what the judge saw, so it is not reviewable here.
      if (!scenario || scenarioHash(scenario) !== a.scenarioHash) { stale++; continue; }
      for (const t of a.turns) for (const r of t.requirements.filter(r => r.by === "judge")) {
        const criterion = scenario.turns[t.index]?.criteria.find(c => c.id === r.id);
        items.push({
          experiment: "E0", runId: run.meta.id, scenarioId: a.scenarioId, scenarioHash: a.scenarioHash, attempt: a.attempt, turn: t.index, requirementId: r.id,
          title: scenario.title, subsystem: scenario.subsystem, difficulty: scenario.difficulty, critical: Boolean(r.critical ?? criterion?.critical),
          context: { description: scenario.description, setup: scenario.setup, turnsSoFar: scenario.turns.slice(0, t.index + 1).map(x => x.input) },
          expected: criterion ? `${criterion.polarity === "must" ? "MUST" : "MUST NOT"}: ${criterion.statement}` : r.id,
          actual: { text: t.observation.text ?? null, output: t.observation.output ?? null },
          judge: { model: run.meta.judgeModel, decision: r.outcome, evidence: r.evidence ?? null, explanation: r.explanation ?? null, confidence: r.confidence ?? null },
          human: { decision: null, note: "" },
        });
      }
    }
  }
  writeFileSync(path.resolve(process.env.AIB_REVIEW_OUT ?? "review-items.json"), JSON.stringify(items, null, 1));
  console.info(`review items: ${items.length}; attempts skipped because the scenario changed since the run: ${stale}`);
});
