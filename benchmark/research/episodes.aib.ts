/**
 * E5 phase A, live: the longitudinal episodes in episodes.ts, each repeated AIB_REPEAT times (default 2), through the
 * production Customer Agent, or with AIB_ARM=bare through the bare-model arm (research arm A) for the architecture comparison.
 *   AIB_EPISODES=1 AIB_MODE=live AIB_ALLOW_PAID=1 AIB_LEDGER=docs/research/ledger/ledger.jsonl AIB_EXPERIMENT=E5 AIB_PHASE=<phase> \
 *   AIB_PHASE_LIMIT_USD=<cap> AIB_LEDGER_LIMIT_USD=52 yarn vitest run --config benchmark/vitest.config.ts benchmark/research/episodes.aib.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { DEFAULT_AGENT_MODEL } from "@/lib/ai/model-roles";
import { realOpenAIKey } from "../host/setup";
import { withTransport, type TransportScope } from "../host/transport";
import { costOf, loadPrices } from "../prices";
import { bareCustomerAdapter } from "../adapters/bare-customer";
import { customerAdapter } from "../adapters/customer";
import { episodes, runEpisode } from "./episodes";

it.skipIf(process.env.AIB_EPISODES !== "1")("E5 phase A: longitudinal episodes (live)", async () => {
  if (process.env.AIB_MODE !== "live" || process.env.AIB_ALLOW_PAID !== "1" || !realOpenAIKey || !process.env.AIB_LEDGER)
    throw new Error("Calls a paid model: set AIB_MODE=live, AIB_ALLOW_PAID=1 and AIB_LEDGER with a model key, after approval.");
  const model = process.env.AIB_MODEL_CUSTOMER ?? process.env.AGENT_MODEL ?? DEFAULT_AGENT_MODEL;
  const prices = loadPrices(), repeat = Number(process.env.AIB_REPEAT ?? 2);
  const arm = process.env.AIB_ARM === "bare" ? "bare" : "full";
  const adapter = arm === "bare" ? bareCustomerAdapter : customerAdapter;
  const runs = [];
  for (let r = 0; r < repeat; r++) for (const episode of episodes) {
    const scope: TransportScope = { mode: "live", models: { customer: model, assistant: model, utility: model }, replay: [], recorded: [], calls: [], maxCalls: 60, network: fetch };
    const steps = await withTransport(scope, () => runEpisode(episode, adapter));
    runs.push({ episode: episode.id, repeat: r, pass: steps.every(s => s.pass !== false && !s.error), steps, usd: costOf(scope.calls, prices), calls: scope.calls.length,
      latencyMs: scope.calls.reduce((sum, c) => sum + c.latencyMs, 0), inputTokens: scope.calls.reduce((sum, c) => sum + c.inputTokens, 0),
      outputTokens: scope.calls.reduce((sum, c) => sum + c.outputTokens, 0) });
  }
  const out = path.resolve(process.env.AIB_OUT ?? path.resolve(__dirname, "../reports"), `e5-episodes-${arm}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "run.json"), JSON.stringify({ experiment: "E5-A", arm, model, repeat, runs }, null, 1));
  console.log(`E5-A (${arm}): ${runs.filter(x => x.pass).length}/${runs.length} episodes pass, ${runs.reduce((s, x) => s + (x.usd ?? 0), 0).toFixed(4)} USD, ${out}`);
});
