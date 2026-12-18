import { afterAll, describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import { renderPriceSlots } from "@/lib/products/entity-bridge";
import prices from "@/lib/ai/prices.json";
import { runVariantEvaluation, variantMessages } from "./variant-groups-test-support";

/**
 * The real customer-reply model with variants grouped by the engine, judged by variant-groups-test-support.ts (the
 * judge and the run are proven by variant-groups-test-support.test.ts). Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… LIVE_BUDGET_USD=0.30 yarn vitest run src/lib/orchestration/variant-groups.live.test.ts
 * 18 messages × LIVE_REPEATS (default 2) = 36 generations; LIVE_REPORT=<path> writes every reply, verdict and call.
 *
 * The budget is enforced on the request as it leaves (after the app's client has chosen the model), before it is sent:
 * - one generation is one request: composeProcessReply makes one with no client retries, and a reply the server would
 *   refuse is judged as written, never composed again; any further request is refused;
 * - output: the request must carry max_output_tokens ≤ 2200 (reasoning tokens count inside it);
 * - input: a token is at least one byte, so the request body's UTF-8 size bounds its input tokens; a body over
 *   INPUT_BOUND bytes is refused;
 * - every input token is charged at the highest rate it could be billed at, a 12-hour cache write ($0.50/M for
 *   gpt-5.6-luna, prices.json note), so cache-write charges stay inside the cap; another model is refused.
 * Not inside the cap: nothing the provider bills for these requests that their usage does not report.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const repeats = Math.max(1, Number(process.env.LIVE_REPEATS ?? 2));
const budget = Number(process.env.LIVE_BUDGET_USD ?? 0.3);
const INPUT_BOUND = 60_000, OUTPUT_BOUND = 2_200, MODEL = "gpt-5.6-luna", CACHE_WRITE_MAX = 0.5;
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const rate = prices.models[MODEL];
const highestInput = Math.max(rate.input, CACHE_WRITE_MAX);

type Call = { model: string; status: number; providerError?: string; bodyBytes: number; inputTokens: number; cachedTokens: number; outputTokens: number; reasoningTokens: number; listUsd: number };
const ledger = { calls: [] as Call[], refused: [] as string[], spentUpperUsd: 0, allowed: 0 };

describe.skipIf(!live)("variants grouped by price, with the real model", () => {
  const realFetch = globalThis.fetch;
  const guarded: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://api.openai.com/")) return realFetch(input, init);
    const body = typeof init?.body === "string" ? init.body : "";
    const request = JSON.parse(body || "{}") as { model?: string; max_output_tokens?: number };
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const worst = (bodyBytes * highestInput + OUTPUT_BOUND * rate.output) / 1e6;
    const refuse = (why: string) => { ledger.refused.push(why); throw new Error(`refused before sending: ${why}`); };
    if (request.model !== MODEL) refuse(`model ${request.model}`);
    if (typeof request.max_output_tokens !== "number" || request.max_output_tokens > OUTPUT_BOUND) refuse(`max_output_tokens ${request.max_output_tokens}`);
    if (bodyBytes > INPUT_BOUND) refuse(`body ${bodyBytes} bytes`);
    if (ledger.calls.length >= ledger.allowed) refuse("more requests than generations");
    if (ledger.spentUpperUsd + worst > budget) refuse("budget");
    const response = await realFetch(input, init);
    const answer = (await response.clone().json().catch(() => ({}))) as { error?: { code?: string; type?: string; message?: string }; usage?: { input_tokens?: number; output_tokens?: number;
      input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } } };
    const usage = answer.usage ?? {};
    const providerError = answer.error ? [answer.error.code, answer.error.type, answer.error.message?.slice(0, 200)].filter(Boolean).join(" · ") : undefined;
    const inputTokens = usage.input_tokens ?? 0, cachedTokens = usage.input_tokens_details?.cached_tokens ?? 0, outputTokens = usage.output_tokens ?? 0;
    // A response without usage is charged at its worst case.
    ledger.spentUpperUsd += usage.input_tokens === undefined ? worst : (inputTokens * highestInput + outputTokens * rate.output) / 1e6;
    ledger.calls.push({ model: request.model!, status: response.status, ...(providerError ? { providerError } : {}), bodyBytes, inputTokens, cachedTokens, outputTokens, reasoningTokens: usage.output_tokens_details?.reasoning_tokens ?? 0,
      listUsd: ((inputTokens - cachedTokens) * rate.input + cachedTokens * rate.cachedInput + outputTokens * rate.output) / 1e6 });
    return response;
  };

  afterAll(() => vi.unstubAllGlobals());

  it("meets the acceptance criteria", { timeout: 30 * 60_000 }, async () => {
    ledger.allowed = variantMessages.length * repeats;
    vi.stubGlobal("fetch", guarded);
    const report = await runVariantEvaluation({
      repeats, budgetUsd: budget, rate: { input: highestInput, output: rate.output },
      worst: { inputTokens: INPUT_BOUND, outputTokens: OUTPUT_BOUND },
      render: (raw, product) => renderPriceSlots(raw, [product]),
      log: line => console.info(`${line}\n`),
      compose: async ({ message, product, capture }) => composeProcessReply({ message, env, channel: "instagram", history: [],
        state: initialSnapshot("business", "conversation", "test"), notices: [],
        context: { instructions: "", products: { status: "complete", records: [product] }, knowledge: { status: "complete", records: [] } },
        deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] }, capture }),
    });
    const totals = ledger.calls.reduce((sum, call) => ({ inputTokens: sum.inputTokens + call.inputTokens, cachedTokens: sum.cachedTokens + call.cachedTokens,
      outputTokens: sum.outputTokens + call.outputTokens, reasoningTokens: sum.reasoningTokens + call.reasoningTokens, listUsd: sum.listUsd + call.listUsd }),
    { inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, listUsd: 0 });
    const { rows, ...summary } = report;
    const providerCalls = { requests: ledger.calls.length, refused: ledger.refused, maxBodyBytes: Math.max(0, ...ledger.calls.map(c => c.bodyBytes)),
      spentUpperUsd: Number(ledger.spentUpperUsd.toFixed(6)), ...totals, listUsd: Number(totals.listUsd.toFixed(6)) };
    console.info(JSON.stringify({ messages: variantMessages.length, ...summary, providerCalls }, null, 2));
    if (process.env.LIVE_REPORT) writeFileSync(process.env.LIVE_REPORT, JSON.stringify({ ...summary, providerCalls, calls: ledger.calls, rows }, null, 2));
    expect(report.reasons).toEqual([]);
  });
});
