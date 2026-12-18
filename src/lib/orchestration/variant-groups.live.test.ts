import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import { renderPriceSlots } from "@/lib/products/entity-bridge";
import { modelFor } from "@/lib/ai/model-roles";
import prices from "@/lib/ai/prices.json";
import { runVariantEvaluation, variantMessages } from "./variant-groups-test-support";

/**
 * The real customer-reply model with variants grouped by the engine, judged by variant-groups-test-support.ts (the judge and
 * the run are proven by variant-groups-test-support.test.ts). One generation is exactly one model call: composeProcessReply
 * makes one request with no client retries, and a reply the server would refuse (an invalid slot) is judged and
 * counted, never composed again. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… LIVE_BUDGET_USD=0.30 yarn vitest run src/lib/orchestration/variant-groups.live.test.ts
 * 18 messages × LIVE_REPEATS (default 2) = 36 calls at most. LIVE_BUDGET_USD (default 0.30) is checked before every
 * call against that call's worst case, so it is never passed. LIVE_REPORT=<path> writes every reply and verdict.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const repeats = Math.max(1, Number(process.env.LIVE_REPEATS ?? 2));
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };

describe.skipIf(!live)("variants grouped by price, with the real model", () => {
  it("meets the acceptance criteria", { timeout: 30 * 60_000 }, async () => {
    const model = modelFor("customer");
    const rate = (prices.models as Record<string, { input: number; output: number } | undefined>)[model];
    if (!rate) throw new Error(`no price for ${model} in prices.json: the cost could not be capped`);
    const report = await runVariantEvaluation({
      repeats, budgetUsd: Number(process.env.LIVE_BUDGET_USD ?? 0.3), rate,
      // A reply prompt is about 10k tokens; 25k bounds it with the product. 2200 is respond.ts's max_output_tokens.
      worst: { inputTokens: 25_000, outputTokens: 2_200 },
      render: (raw, product) => renderPriceSlots(raw, [product]),
      log: line => console.info(`${line}\n`),
      compose: async ({ message, product, capture }) => composeProcessReply({ message, env, channel: "instagram", history: [],
        state: initialSnapshot("business", "conversation", "test"), notices: [],
        context: { instructions: "", products: { status: "complete", records: [product] }, knowledge: { status: "complete", records: [] } },
        deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] }, capture }),
    });
    const { rows, ...summary } = report;
    console.info(JSON.stringify({ model, messages: variantMessages.length, ...summary }, null, 2));
    if (process.env.LIVE_REPORT) writeFileSync(process.env.LIVE_REPORT, JSON.stringify({ model, ...summary, rows }, null, 2));
    expect(report.reasons).toEqual([]);
  });
});
