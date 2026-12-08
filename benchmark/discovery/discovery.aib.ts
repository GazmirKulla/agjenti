/**
 * The discovery harness, live: the runtime discovery pipeline (src/lib/business-assistant/attention-findings.ts, the
 * code the weekly job runs) on the P3-0 cases.
 *   AIB_DISCOVERY=1 AIB_MODE=live AIB_ALLOW_PAID=1 yarn aib benchmark/discovery/discovery.aib.ts
 * Refused without those flags and a real model key, so never run without approval. Each case runs the reading, merge
 * and verifier through the Model Port; the result is scored by score.ts under every support policy. AIB_MAX_USD caps
 * the run (default 2 USD). AIB_DISCOVERY_SET picks the dataset: v1 (default, the first evaluation's cases), v2, or both;
 * each result names its dataset so v1 and v2 are reported apart. The judge's questions (does a statement say what its
 * quotes show) are listed, not answered: a pass here is not evidence that the model discovers anything a person would find useful.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { DEFAULT_AGENT_MODEL } from "@/lib/ai/model-roles";
import { realOpenAIKey } from "../host/setup";
import { withTransport, type TransportScope } from "../host/transport";
import { costOf, loadPrices } from "../prices";
import { discoveryCases } from "./cases";
import { discoveryCasesV2 } from "./cases-v2";
import { DEFAULTS, DISCOVERY_PIPELINE, discover, promptHashes } from "./pipeline";
import { POLICIES, scoreCase, scoreVerifier } from "./score";

it.skipIf(process.env.AIB_DISCOVERY !== "1")("discovery harness (live)", async () => {
  if (process.env.AIB_MODE !== "live" || process.env.AIB_ALLOW_PAID !== "1" || !realOpenAIKey)
    throw new Error("Discovery calls a paid model: set AIB_MODE=live and AIB_ALLOW_PAID=1 with a model key, after approval.");
  const model = process.env.AIB_MODEL_ASSISTANT ?? process.env.AGENT_MODEL ?? DEFAULT_AGENT_MODEL;
  const maxUsd = Number(process.env.AIB_MAX_USD ?? 2);
  const prices = loadPrices();
  if (!prices[model]) throw new Error(`No price for ${model}: add it to src/lib/ai/prices.json before a capped run.`);
  const set = process.env.AIB_DISCOVERY_SET ?? "v1";
  const pool = set === "v2" ? discoveryCasesV2 : set === "both" ? [...discoveryCases, ...discoveryCasesV2] : discoveryCases;
  const cases = process.env.AIB_IDS ? pool.filter(c => process.env.AIB_IDS!.split(",").includes(c.id)) : pool;
  let spent = 0;
  const results = [];
  for (const c of cases) {
    if (spent >= maxUsd) { results.push({ caseId: c.id, skipped: "run_budget_reached" }); continue; }
    const scope: TransportScope = { mode: "live", models: { customer: model, assistant: model, utility: model }, replay: [], recorded: [], calls: [], maxCalls: 60, network: fetch };
    const run = await withTransport(scope, () => discover(c));
    const cost = costOf(scope.calls, prices) ?? 0;
    spent += cost;
    // Each call's stage, tokens, latency and cost, so a report can split them by stage (reading, merge, verifier).
    const modelCalls = scope.calls.map(call => ({ format: call.format, ok: call.ok, latencyMs: call.latencyMs, inputTokens: call.inputTokens,
      cachedTokens: call.cachedTokens, outputTokens: call.outputTokens, usd: costOf([call], prices) }));
    const base = { caseId: c.id, dataset: c.dataset ?? "v1", calls: scope.calls.length, usd: cost, trace: run.trace, modelCalls, dropped: run.dropped };
    if (!run.ok) { results.push({ ...base, failure: run.failure, stage: run.stage }); continue; }
    const scores = POLICIES.map(policy => scoreCase(c, run.output, policy, run.read));
    results.push({ ...base, output: run.output, scores, context: run.context, knowledgeNote: run.knowledgeNote,
      knowledgeNoteExpected: c.truth.knowledgeNote ?? null, materiality: run.materiality, rejected: run.rejected,
      verifier: scoreVerifier(c, scores[2], run.rejected) });
  }
  const out = path.resolve(process.env.AIB_OUT ?? path.resolve(__dirname, "../reports"), `discovery-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "run.json"), JSON.stringify({ pipeline: DISCOVERY_PIPELINE, dataset: set, model, prompts: promptHashes(), settings: DEFAULTS,
    note: "Live harness run: validity and support are measured; usefulness, novelty to the owner and resolution are not.", spentUsd: spent, results }, null, 1));
  console.log(`discovery: ${results.length} cases, ${spent.toFixed(4)} USD, report ${out}`);
});
