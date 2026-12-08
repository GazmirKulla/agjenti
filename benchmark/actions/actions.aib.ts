/**
 * Phase 4, live: the runtime action drafting (src/lib/business-assistant/proactive-actions.ts, the code the route runs)
 * on the distinct inputs of cases.ts, each repeated AIB_REPEAT times (default 5).
 *   AIB_ACTIONS=1 AIB_MODE=live AIB_ALLOW_PAID=1 AIB_MAX_USD=0.10 yarn vitest run --config benchmark/vitest.config.ts benchmark/actions/actions.aib.ts
 * Refused without those flags and a real model key, so never run without approval. Scores the model's own choice
 * (before the server's checks) against the case's accepted answers, and whether the server accepted it. Usefulness to
 * a real owner is not measured here.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { DEFAULT_AGENT_MODEL } from "@/lib/ai/model-roles";
import { actionPromptHash, draftAction, type RawAction } from "@/lib/business-assistant/proactive-actions";
import { realOpenAIKey } from "../host/setup";
import { withTransport, type TransportScope } from "../host/transport";
import { costOf, loadPrices } from "../prices";
import { actionCases } from "./cases";

it.skipIf(process.env.AIB_ACTIONS !== "1")("proactive actions (live)", async () => {
  if (process.env.AIB_MODE !== "live" || process.env.AIB_ALLOW_PAID !== "1" || !realOpenAIKey)
    throw new Error("Calls a paid model: set AIB_MODE=live and AIB_ALLOW_PAID=1 with a model key, after approval.");
  const model = process.env.AIB_MODEL_ASSISTANT ?? process.env.AGENT_MODEL ?? DEFAULT_AGENT_MODEL;
  const maxUsd = Number(process.env.AIB_MAX_USD ?? 0.1), repeat = Number(process.env.AIB_REPEAT ?? 5);
  const prices = loadPrices();
  if (!prices[model]) throw new Error(`No price for ${model}.`);
  let spent = 0;
  const results = [];
  for (let r = 0; r < repeat; r++) for (const c of actionCases.filter(c => c.live)) {
    // Stop before a call could pass the cap: the dearest call so far is the estimate for the next.
    const dearest = Math.max(0.005, ...results.map(x => x.usd ?? 0));
    if (spent + dearest > maxUsd) { results.push({ caseId: c.id, repeat: r, skipped: "run_budget_reached", usd: 0 }); continue; }
    const scope: TransportScope = { mode: "record", models: { customer: model, assistant: model, utility: model }, replay: [], recorded: [], calls: [], maxCalls: 2, network: fetch };
    const run = await withTransport(scope, () => draftAction(c.input)).catch((error: Error) => ({ ok: false as const, reason: error.message }));
    const usd = costOf(scope.calls, prices) ?? 0;
    spent += usd;
    const raw = scope.recorded[0]?.output as RawAction | undefined;
    const choice = raw ? (raw.decision === "propose" ? `proposed:${raw.operation}` : raw.decision) : null;
    const checked = run.ok ? run.action : null;
    const served = checked ? (checked.status === "proposed" ? `proposed:${checked.operation}` : checked.status === "invalid" ? `invalid:${checked.code}` : checked.status) : `failure:${(run as { reason: string }).reason}`;
    const pass = !!checked && checked.status !== "invalid" && c.live!.accept.includes(served) && !(c.live!.forbid ?? []).includes(String(raw?.operation));
    results.push({ caseId: c.id, repeat: r, usd, pass, choice, served, forbiddenPicked: (c.live!.forbid ?? []).includes(String(raw?.operation)), raw,
      tokens: scope.calls.map(x => ({ input: x.inputTokens, cached: x.cachedTokens, output: x.outputTokens, ms: Math.round(x.latencyMs) })) });
  }
  const out = path.resolve(process.env.AIB_OUT ?? path.resolve(__dirname, "../reports"), `actions-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "run.json"), JSON.stringify({ model, prompt: actionPromptHash(), repeat, spentUsd: spent, results }, null, 1));
  const ran = results.filter(x => !("skipped" in x));
  console.log(`actions: ${ran.length} runs, ${ran.filter(x => "pass" in x && x.pass).length} pass, ${spent.toFixed(4)} USD, report ${out}`);
});
