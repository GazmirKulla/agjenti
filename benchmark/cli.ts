import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { agentModel } from "@/lib/ai/model-roles";
import { listPromptFiles } from "@/lib/ai/prompts/files";
import { compareRuns, gateFailures } from "@/lib/benchmark/compare";
import { datasetSummary, loadDataset, selectScenarios } from "@/lib/benchmark/dataset";
import { RUBRIC_VERSION, RUN_CONTRACT, type RunResult } from "@/lib/benchmark/run";
import type { Scenario } from "@/lib/benchmark/scenario";
import { datasetHash } from "@/lib/benchmark/scenario";
import { buildScorecard } from "@/lib/benchmark/scorecard";
import { SPLITS, SUBSYSTEMS, TAXONOMY_VERSION, TIERS, type ModelMode, type Split, type Subsystem, type Tier } from "@/lib/benchmark/taxonomy";
import { realOpenAIKey } from "./host/setup";
import { loadHeldout } from "./heldout";
import { JUDGE_PROMPT, modelJudge } from "./judge";
import { costOf, loadPrices } from "./prices";
import { renderReport } from "./report";
import { calibrationFor, writeReviewSheet } from "./reviews";
import { runScenarios } from "./runner";
import type { ModelCall } from "@/lib/benchmark/observation";

export type RunEnv = {
  tier: Tier; mode: ModelMode; allowPaid: boolean; ids: string[]; subsystems: Subsystem[]; splits: Split[];
  repeats: number; concurrency: number; maxCalls: number; maxUsd: number | null;
  models: { customer: string; assistant: string; utility: string }; judgeModel: string | null;
  heldout: { use: boolean; reason: string | null }; out: string; baseline: string | null; updateBaseline: boolean;
};

const list = (value: string | undefined) => (value ?? "").split(",").map(v => v.trim()).filter(Boolean);
const pick = <T extends string>(values: readonly T[], raw: string | undefined, fallback: T): T => (values as readonly string[]).includes(raw ?? "") ? raw as T : fallback;

export function readRunEnv(env: NodeJS.ProcessEnv): RunEnv {
  const tier = pick(TIERS, env.AIB_TIER, "smoke");
  const mode = pick(["replay", "live", "record"] as const, env.AIB_MODE, "replay");
  const model = agentModel();
  return {
    tier, mode, allowPaid: env.AIB_ALLOW_PAID === "1",
    ids: list(env.AIB_IDS), subsystems: list(env.AIB_SUBSYSTEMS).filter((s): s is Subsystem => (SUBSYSTEMS as readonly string[]).includes(s)),
    splits: list(env.AIB_SPLITS).filter((s): s is Split => (SPLITS as readonly string[]).includes(s)),
    repeats: Math.max(1, Math.min(20, Number(env.AIB_REPEATS ?? 1) || 1)), concurrency: Math.max(1, Math.min(8, Number(env.AIB_CONCURRENCY ?? 2) || 2)),
    maxCalls: Math.max(1, Number(env.AIB_MAX_CALLS ?? 400) || 400), maxUsd: env.AIB_MAX_USD ? Number(env.AIB_MAX_USD) : null,
    models: { customer: env.AIB_MODEL_CUSTOMER ?? model, assistant: env.AIB_MODEL_ASSISTANT ?? model, utility: env.AIB_MODEL_UTILITY ?? model },
    judgeModel: env.AIB_JUDGE_MODEL?.trim() || null,
    heldout: { use: env.AIB_HELDOUT === "1", reason: env.AIB_HELDOUT_REASON?.trim() || null },
    out: env.AIB_OUT ?? path.resolve(__dirname, "reports"), baseline: env.AIB_BASELINE ?? (tier === "smoke" ? path.resolve(__dirname, "baselines/smoke.json") : null),
    updateBaseline: env.AIB_UPDATE_BASELINE === "1",
  };
}

/** The scenarios a tier runs. Held-out cases only on request, with a stated reason (never while tuning prompts). */
export function scenariosFor(env: RunEnv, all: readonly Scenario[], heldout: readonly Scenario[]): Scenario[] {
  const pool = env.heldout.use ? [...all, ...heldout] : [...all];
  const base = selectScenarios(pool, { ids: env.ids, subsystems: env.subsystems, splits: env.splits });
  switch (env.tier) {
    case "smoke": return base.filter(s => s.tiers.includes("smoke"));
    case "core": return base.filter(s => s.tiers.includes("core") || s.tiers.includes("smoke"));
    case "regression": return base.filter(s => s.split === "regression" || s.tiers.includes("regression"));
    case "subsystem": if (!env.subsystems.length) throw new Error("AIB_SUBSYSTEMS is required for the subsystem tier"); return base;
    case "experimental": return base.filter(s => s.tiers.includes("experimental") || env.ids.length > 0);
    case "full": return base;
  }
}

function git(args: string[]) { try { return execFileSync("git", args, { encoding: "utf8" }).trim(); } catch { return null; } }
/** The hash of every prompt the platform loads and of the judge's, so a prompt change is visible in the run record. */
function promptHash() {
  const files = listPromptFiles().map(file => `${file.path}\n${file.body}`).sort();
  return createHash("sha256").update([...files, JUDGE_PROMPT].join("\n\u0000")).digest("hex");
}

export type BaselineFile = { runId: string; datasetHash: string; scenarios: Record<string, { hash: string; outcome: string }> };
export function baselineRun(file: BaselineFile): RunResult {
  return { meta: { id: file.runId, datasetHash: file.datasetHash } as RunResult["meta"], attempts: Object.entries(file.scenarios).map(([scenarioId, s]) => ({
    scenarioId, scenarioVersion: 0, scenarioHash: s.hash, attempt: 1, outcome: s.outcome as "pass", turns: [], diagnoses: [], latencyMs: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0, startedAt: "" })) };
}

const judgeCost = (calls: readonly ModelCall[], prices: ReturnType<typeof loadPrices>) => { const usd = costOf(calls, prices); return usd === null ? "unknown" : `$${usd.toFixed(4)}`; };

export async function executeRun(env: RunEnv) {
  if (env.mode !== "replay" && !env.allowPaid) throw new Error("A live or record run calls a paid model: set AIB_ALLOW_PAID=1 after approval.");
  if (env.mode !== "replay" && !realOpenAIKey) throw new Error("A live or record run needs OPENAI_API_KEY.");
  if (env.heldout.use && !env.heldout.reason) throw new Error("A held-out run needs AIB_HELDOUT_REASON (it is recorded with the run).");
  const prices = loadPrices();
  // A cost limit is enforced only if every paid model, the judge's included, has a price: otherwise refuse to start.
  if (env.mode !== "replay" && env.maxUsd !== null) {
    const models = [...new Set([...Object.values(env.models), ...(env.judgeModel ? [env.judgeModel] : [])])];
    const unpriced = models.filter(model => costOf([{ model, inputTokens: 1, cachedTokens: 0, outputTokens: 1 } as ModelCall], prices) === null);
    if (unpriced.length) throw new Error(`AIB_MAX_USD cannot be enforced: no price for ${unpriced.join(", ")} in src/lib/ai/prices.json.`);
  }
  const all = loadDataset();
  const heldout = env.heldout.use ? loadHeldout() : [];
  const scenarios = scenariosFor(env, all, heldout);
  const network = env.mode === "replay" ? undefined : globalThis.fetch;
  const judgeCalls: ModelCall[] = [];
  const judge = env.judgeModel && network ? modelJudge(env.judgeModel, network, { calls: judgeCalls }) : undefined;
  const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${env.tier}-${randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  const { attempts, stopReason } = await runScenarios(scenarios, { mode: env.mode, models: env.models, repeats: env.repeats, concurrency: env.concurrency,
    diagnostics: process.env.AIB_DIAGNOSTICS === "1", prices, budget: { maxModelCalls: env.maxCalls, maxCostUsd: env.maxUsd }, network, judge, judgeCalls });
  const notes = [
    env.judgeModel && env.judgeModel === env.models.customer ? "The judge is the same model as the customer agent; its verdicts may be biased toward that model." : null,
    env.heldout.use ? `Held-out cases included: ${env.heldout.reason}` : null,
    judgeCalls.length ? `Judge: ${judgeCalls.length} calls, ${judgeCalls.reduce((s, c) => s + c.inputTokens, 0)} input and ${judgeCalls.reduce((s, c) => s + c.outputTokens, 0)} output tokens, cost ${judgeCost(judgeCalls, prices)}, counted in the run's cost limit.` : null,
  ].filter(Boolean).join(" ");
  const run: RunResult = { meta: {
    contract: RUN_CONTRACT, id, createdAt, finishedAt: new Date().toISOString(), status: stopReason === "cancelled" ? "cancelled" : "completed", tier: env.tier, mode: env.mode,
    gitCommit: git(["rev-parse", "HEAD"]), gitDirty: Boolean(git(["status", "--porcelain", "--", "src", "prompts", "benchmark"])),
    models: env.mode === "replay" ? { customer: "replay", assistant: "replay", utility: "replay" } : env.models, judgeModel: judge ? env.judgeModel : null,
    evaluationVersion: "aib-evaluation-2", promptHash: promptHash(), datasetVersion: datasetSummary(all).version, datasetHash: datasetHash(scenarios), rubricVersion: RUBRIC_VERSION, taxonomyVersion: TAXONOMY_VERSION,
    repeats: env.repeats, filters: { splits: env.splits, subsystems: env.subsystems, scenarioIds: env.ids },
    environment: { node: process.version, platform: process.platform }, budget: { maxModelCalls: env.maxCalls, maxCostUsd: env.maxUsd },
    ...(stopReason ? { stopReason } : {}), ...(notes ? { notes } : {}),
  }, attempts };
  const scorecard = buildScorecard(run, scenarios);
  const dir = path.join(env.out, id);
  mkdirSync(dir, { recursive: true });
  const diagnostics = attempts.flatMap(attempt => attempt.turns.flatMap(({ index, observation }) => {
    const { diagnostic } = observation;
    delete observation.diagnostic;
    return diagnostic ? [{ scenarioId: attempt.scenarioId, attempt: attempt.attempt, turn: index, diagnostic }] : [];
  }));
  if (diagnostics.length) writeFileSync(path.join(dir, "diagnostics.json"), JSON.stringify(diagnostics, null, 1), { mode: 0o600 });
  writeFileSync(path.join(dir, "run.json"), JSON.stringify(run, null, 1));
  writeFileSync(path.join(dir, "scorecard.json"), JSON.stringify(scorecard, null, 1));
  if (judge) writeReviewSheet(dir, run, scenarios);
  if (env.mode === "record") writeFileSync(path.join(dir, "recorded.json"), JSON.stringify(scenarios.map(s => ({ id: s.id, turns: s.turns.map(t => t.replay ?? null) })), null, 1));

  let gate: string[] = [];
  let comparison = null;
  if (env.baseline && existsSync(env.baseline)) {
    comparison = compareRuns(baselineRun(JSON.parse(readFileSync(env.baseline, "utf8")) as BaselineFile), run);
    gate = gateFailures(comparison);
  }
  // Errors that are not the agent's (a stale recording, an invalid scenario) fail the gate too: the benchmark is broken.
  gate.push(...attempts.filter(a => a.outcome === "error" && a.turns.every(t => t.observation.error?.layer !== "timeout"))
    .map(a => `error in ${a.scenarioId}#${a.attempt}: ${a.reason ?? a.turns.find(t => t.observation.error)?.observation.error?.code ?? "unknown"}`));
  if (env.updateBaseline && env.baseline) {
    const file: BaselineFile = { runId: id, datasetHash: run.meta.datasetHash, scenarios: Object.fromEntries(attempts.filter(a => a.attempt === 1).map(a => [a.scenarioId, { hash: a.scenarioHash, outcome: a.outcome }])) };
    mkdirSync(path.dirname(env.baseline), { recursive: true });
    writeFileSync(env.baseline, `${JSON.stringify(file, null, 1)}\n`);
  }
  const calibration = judge ? calibrationFor(env.out, run) : null;
  writeFileSync(path.join(dir, "report.md"), renderReport(run, scorecard, scenarios, comparison, gate, calibration));
  console.info(`AIB ${env.tier}/${env.mode}: ${attempts.length} attempts; report ${path.join(dir, "report.md")}`);
  return { run, scorecard, gateFailures: gate, dir };
}
