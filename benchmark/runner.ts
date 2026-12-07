import { evaluateChecks, unchecked, unjudged } from "@/lib/benchmark/checks";
import { attemptOutcome } from "@/lib/benchmark/recount";
import { diagnose } from "@/lib/benchmark/diagnosis";
import type { RequirementResult, ScenarioAttempt, TurnObservation, TurnResult } from "@/lib/benchmark/observation";
import { scenarioHash, type Scenario } from "@/lib/benchmark/scenario";
import type { ModelMode } from "@/lib/benchmark/taxonomy";
import { adapterFor } from "./adapters";
import { classifyError, TurnTimeout } from "./host/errors";
import { withTransport, type TransportScope } from "./host/transport";
import { withWorld } from "./host/world";
import { costOf, type PriceTable } from "./prices";
import type { ModelCall } from "@/lib/benchmark/observation";
import type { Judge } from "./judge";

/**
 * Runs scenarios through their subsystem's production entry point and evaluates them. One attempt is one fresh
 * session against a fresh world; repeated attempts measure reliability. A run stops taking new attempts when it is
 * cancelled or its budget is spent; what already ran is kept and reported.
 */
export type RunOptions = {
  mode: ModelMode;
  models: TransportScope["models"];
  repeats: number;
  concurrency: number;
  prices: PriceTable;
  /** The run's limits across all attempts. */
  budget: { maxModelCalls: number; maxCostUsd: number | null };
  /** The real fetch for live and record runs; never given to a replay run. */
  network?: typeof fetch;
  judge?: Judge;
  /** Where the judge records its model calls: their cost counts toward budget.maxCostUsd like the system's. */
  judgeCalls?: readonly ModelCall[];
  diagnostics?: boolean;
  signal?: AbortSignal;
  onAttempt?: (attempt: ScenarioAttempt) => void;
};

/** costUsd is the system's and the judge's together; the call budget counts only the system's calls. */
type Spent = { calls: number; costUsd: number; systemUsd: number };
const addJudgeCost = (spent: Spent, options: RunOptions) => { spent.costUsd = spent.systemUsd + (options.judgeCalls ? costOf(options.judgeCalls, options.prices) ?? 0 : 0); };

const timeout = <T>(work: Promise<T>, ms: number) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new TurnTimeout()), ms);
  work.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});

function notRun(scenario: Scenario, attempt: number, outcome: "not_evaluated" | "not_supported" | "error", reason: string): ScenarioAttempt {
  return { scenarioId: scenario.id, scenarioVersion: scenario.version, scenarioHash: scenarioHash(scenario), attempt, outcome, reason, turns: [], diagnoses: [],
    latencyMs: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: null, startedAt: new Date().toISOString() };
}

/** Why a scenario cannot run in this mode, if it cannot. */
export function runnable(scenario: Scenario, mode: ModelMode, network: boolean): string | null {
  if (mode === "replay" && scenario.turns.some(turn => !turn.replay)) return "no_recorded_outputs";
  if (mode !== "replay" && scenario.replayOnly) return "premise_is_recorded_reading";
  if (mode !== "replay" && !network) return "no_model_access";
  return null;
}

export async function runAttempt(scenario: Scenario, attempt: number, options: RunOptions, spent: Spent): Promise<ScenarioAttempt> {
  const adapter = adapterFor(scenario.subsystem);
  if (!adapter) return notRun(scenario, attempt, "not_supported", `no adapter for ${scenario.subsystem}`);
  const unsupported = scenario.dimensions.filter(dimension => !adapter.dimensions.includes(dimension));
  if (unsupported.length === scenario.dimensions.length) return notRun(scenario, attempt, "not_supported", `dimensions not supported: ${unsupported.join(",")}`);
  const blocked = runnable(scenario, options.mode, Boolean(options.network));
  if (blocked) return notRun(scenario, attempt, "not_evaluated", blocked);
  const setup = adapter.setup.safeParse(scenario.setup);
  if (!setup.success) return notRun(scenario, attempt, "error", `invalid setup: ${setup.error.issues[0]?.path.join(".")} ${setup.error.issues[0]?.message}`);
  const inputs = scenario.turns.map(turn => adapter.input.safeParse(turn.input));
  const badInput = inputs.findIndex(input => !input.success);
  if (badInput >= 0) return notRun(scenario, attempt, "error", `invalid input in turn ${badInput + 1}`);

  const startedAt = new Date().toISOString();
  const started = performance.now();
  const world = adapter.world(setup.data);
  const session = adapter.start(setup.data);
  const turns: TurnResult[] = [];
  const transcript: { from: string; text: string }[] = [];
  let stopped = false;
  for (const [index, turn] of scenario.turns.entries()) {
    const input = inputs[index].data;
    const scope: TransportScope = { mode: options.mode, models: options.models, replay: [...(turn.replay ?? [])], recorded: [], calls: [], stages: [],
      ...(options.diagnostics && options.mode === "replay" ? { diagnostic: [] } : {}),
      maxCalls: Math.min(scenario.limits.maxModelCalls, Math.max(0, options.budget.maxModelCalls - spent.calls)), network: options.mode === "replay" ? undefined : options.network };
    const turnStart = performance.now();
    let observation: TurnObservation;
    if (stopped) {
      turns.push({ index, observation: { output: {}, modelCalls: [], latencyMs: 0, stages: [] },
        requirements: [...turn.checks.map(check => unchecked(check, "an earlier turn failed")), ...turn.criteria.map(criterion => unjudged(criterion, "an earlier turn failed"))] });
      continue;
    }
    try {
      const produced = await timeout(withWorld(world, () => withTransport(scope, () => session.turn(input, index))), scenario.limits.timeoutMs);
      observation = { output: produced.output, ...(produced.text !== undefined ? { text: produced.text } : {}), modelCalls: scope.calls, latencyMs: performance.now() - turnStart, stages: produced.stages ?? [] };
      // A transport failure the production code handled (a reading that fell back, a wrapped error) is still the benchmark's.
      if (scope.failure) observation.error = classifyError(scope.failure);
      // Recorded answers the production path no longer asked for: the path changed since the recording.
      else if (options.mode === "replay" && scope.replay.length)
        observation.error = { code: `replay_unused:${scope.replay.map(call => call.format).join(",")}`, layer: "infrastructure", verified: true };
    } catch (error) {
      observation = { output: {}, error: classifyError(scope.failure ?? error), modelCalls: scope.calls, latencyMs: performance.now() - turnStart, stages: [...(scope.stages ?? [])] };
      stopped = true;
    }
    if (scope.diagnostic?.length) observation.diagnostic = scope.diagnostic;
    spent.calls += scope.calls.length;
    spent.systemUsd += costOf(scope.calls, options.prices) ?? 0;
    addJudgeCost(spent, options);
    if (options.mode === "record") (turn as { replay?: unknown }).replay = scope.recorded;
    const requirements: RequirementResult[] = evaluateChecks(turn.checks, observation);
    transcript.push({ from: (input as { from?: string })?.from ?? "input", text: typeof (input as { text?: unknown })?.text === "string" ? (input as { text: string }).text : JSON.stringify(input) });
    if (turn.criteria.length) {
      const judged = options.judge && observation.text !== undefined && !observation.error
        ? await options.judge({ scenario, turnIndex: index, transcript: [...transcript], observation, criteria: turn.criteria }).catch(() => null) : null;
      addJudgeCost(spent, options);
      requirements.push(...(judged ?? turn.criteria.map(criterion => unjudged(criterion, options.judge ? "the judge could not evaluate this output" : "no judge in this run"))));
    }
    if (observation.text) transcript.push({ from: "agent", text: observation.text });
    turns.push({ index, observation, requirements });
  }
  const calls = turns.flatMap(turn => turn.observation.modelCalls);
  const outcome = attemptOutcome(turns);
  return { scenarioId: scenario.id, scenarioVersion: scenario.version, scenarioHash: scenarioHash(scenario), attempt, outcome, turns, diagnoses: diagnose(turns),
    latencyMs: performance.now() - started, inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0), outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
    cachedTokens: calls.reduce((sum, call) => sum + call.cachedTokens, 0), costUsd: options.mode === "replay" ? 0 : costOf(calls, options.prices), startedAt };
}

/** Runs every scenario `repeats` times with bounded concurrency; stops early on cancellation or budget. */
export async function runScenarios(scenarios: readonly Scenario[], options: RunOptions): Promise<{ attempts: ScenarioAttempt[]; stopReason?: string }> {
  const queue = scenarios.flatMap(scenario => Array.from({ length: options.repeats }, (_, i) => ({ scenario, attempt: i + 1 })));
  const attempts: ScenarioAttempt[] = [];
  const spent: Spent = { calls: 0, costUsd: 0, systemUsd: 0 };
  let stopReason: string | undefined;
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (options.signal?.aborted) { stopReason = "cancelled"; break; }
      if (spent.calls >= options.budget.maxModelCalls && options.mode !== "replay") { stopReason = "model_call_budget"; break; }
      if (options.budget.maxCostUsd !== null && spent.costUsd >= options.budget.maxCostUsd) { stopReason = "cost_budget"; break; }
      const result = await runAttempt(next.scenario, next.attempt, options, spent).catch(error =>
        notRun(next.scenario, next.attempt, "error", `runner: ${error instanceof Error ? error.message.slice(0, 160) : "unknown"}`));
      attempts.push(result);
      options.onAttempt?.(result);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency, 16)) }, worker));
  attempts.sort((a, b) => a.scenarioId.localeCompare(b.scenarioId) || a.attempt - b.attempt);
  return { attempts, ...(stopReason ? { stopReason } : {}) };
}
