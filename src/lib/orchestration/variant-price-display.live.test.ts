import { afterAll, describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { initialSnapshot } from "./contracts";
import { composeProcessReply, type ReplyRetry } from "./respond";
import type { Environment } from "./transition";
import { readCheckoutFulfillment } from "./version-store";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { fulfillmentForAgent } from "@/lib/fulfillment/model";
import { renderPriceSlots, UNVERIFIED_SLOTS } from "@/lib/products/entity-bridge";
import { createServiceSupabase } from "@/lib/supabase/service";
import prices from "@/lib/ai/prices.json";
import { replyText } from "./variant-groups-test-support";

/**
 * The prices of a product whose variants differ in price, with the real customer-reply model (Zana Store,
 * 2026-12-19: a shared puzzle post and "sa kushton nje" got "2200–2700 Lek" for two formats of 2200 and 2700).
 * Reads the business's products as a live reply does (read only); a reply the server refuses is composed again with
 * the catalog retry, as in production. Calls OpenAI, so only on request:
 *   AGJENTI_LIVE_EVAL=1 LIVE_BUSINESS_ID=<uuid> yarn vitest run src/lib/orchestration/variant-price-display.live.test.ts
 * LIVE_REPEATS (default 2), LIVE_BUDGET_USD (default 0.4), LIVE_REPORT=<path>.
 *
 * Accepted: the final reply has no range of the catalog's currency for a product whose prices are given
 * each one, and no slot the server refused. The messages are test data; how the reply reads them is the model's.
 * The budget guard is the one of variant-groups.live.test.ts.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim()) && Boolean(process.env.LIVE_BUSINESS_ID?.trim());
const repeats = Math.max(1, Number(process.env.LIVE_REPEATS ?? 2));
const budget = Number(process.env.LIVE_BUDGET_USD ?? 0.4);
const INPUT_BOUND = 90_000, OUTPUT_BOUND = 2_200, MODEL = "gpt-5.6-luna", CACHE_WRITE_MAX = 0.5;
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const rate = prices.models[MODEL];
const highestInput = Math.max(rate.input, CACHE_WRITE_MAX);

const sharedPost = JSON.stringify({ channelReferences: [{ ref: "r1", kind: "shared_post", inThisTurn: true, available: true,
  content: "🧩 Puzzle i Personalizuar 🌼\n\n🧒 Për mosha të ndryshme", contentFrom: "caption", ownedByBusiness: true }],
  note: "A post the customer shared from the business's account." });
type Case = { id: string; message: string; attachments?: string };
const cases: Case[] = [
  { id: "sq-shared-post", message: "sa kushton nje", attachments: sharedPost },
  { id: "en-shared-post", message: "how much is one?", attachments: sharedPost },
  { id: "sq-one-product", message: "Sa kushton puzzle me personazhe?" },
  { id: "en-all-puzzles", message: "What are the prices of your personalised puzzles?" },
];

type Call = { status: number; inputTokens: number; cachedTokens: number; outputTokens: number; listUsd: number };
const ledger = { calls: [] as Call[], refused: [] as string[], spentUpperUsd: 0, allowed: 0 };
/** A range of amounts in the catalog's currency: "2200–2700 Lek", "2200 - 2700 ALL". */
const ownRange = /\d+(?:[.,]\d+)?\s*[–-]\s*\d+(?:[.,]\d+)?\s*(?:ALL|Lek[eë]?)(?![\p{L}])/iu;
const ownAmount = /\d+(?:[.,]\d+)?\s*(?:ALL|Lek[eë]?)(?![\p{L}])/iu;

describe.skipIf(!live)("variant prices given each one, with the real model", () => {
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
    const answer = (await response.clone().json().catch(() => ({}))) as { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } };
    const usage = answer.usage ?? {};
    const inputTokens = usage.input_tokens ?? 0, cachedTokens = usage.input_tokens_details?.cached_tokens ?? 0, outputTokens = usage.output_tokens ?? 0;
    ledger.spentUpperUsd += usage.input_tokens === undefined ? worst : (inputTokens * highestInput + outputTokens * rate.output) / 1e6;
    ledger.calls.push({ status: response.status, inputTokens, cachedTokens, outputTokens,
      listUsd: ((inputTokens - cachedTokens) * rate.input + cachedTokens * rate.cachedInput + outputTokens * rate.output) / 1e6 });
    return response;
  };
  afterAll(() => vi.unstubAllGlobals());

  it("gives each format's price, never one range for the product", { timeout: 30 * 60_000 }, async () => {
    const businessId = process.env.LIVE_BUSINESS_ID!.trim();
    const grounding = await readBusinessGrounding(createServiceSupabase(), businessId, null);
    const products = grounding.products.records;
    expect(products.filter(p => p.priceDisplay === "each").length, "no product whose prices are given each one").toBeGreaterThan(0);
    const fulfillment = fulfillmentForAgent(await readCheckoutFulfillment(businessId), products.map(p => p.id));

    ledger.allowed = cases.length * repeats * 2;
    vi.stubGlobal("fetch", guarded);
    const rows: { id: string; repeat: number; attempts: number; reply: string; reasons: string[]; priced: boolean }[] = [];
    for (let repeat = 1; repeat <= repeats; repeat++) for (const c of cases) {
      const reasons: string[] = [];
      let reply = "", attempts = 0, retry: ReplyRetry | undefined;
      for (; attempts < 2;) {
        attempts++;
        let raw = "";
        try {
          await composeProcessReply({ message: c.message, env, channel: "instagram", history: [], retry,
            state: initialSnapshot("business", "conversation", "test"), notices: [],
            context: { instructions: "", products: { status: "complete", records: products }, knowledge: { status: "complete", records: [] }, fulfillment, ...(c.attachments ? { attachments: c.attachments } : {}) },
            deadline: Date.now() + 60000, missing: { mode: "wait", handoffMessage: "", requests: [] },
            capture: (stage, value) => { if (stage === "validated") raw = replyText(value); } });
        } catch (error) {
          // The server refused a slot (the product's range among them): composed again, as in production.
          if ((error as { code?: string }).code === "invalid_catalog_slot" && attempts < 2) { retry = "catalog"; continue; }
          reasons.push(`compose failed: ${(error as Error).message}`); break;
        }
        reply = renderPriceSlots(raw, products);
        if (!Object.values(UNVERIFIED_SLOTS).some(mark => reply.includes(mark))) break;
        retry = "catalog";
      }
      if (Object.values(UNVERIFIED_SLOTS).some(mark => reply.includes(mark))) reasons.push("refused twice");
      if (ownRange.test(reply)) reasons.push("a range");
      // A question back (which of the two puzzles) is a valid reply to an ambiguous post: counted, not failed.
      const priced = ownAmount.test(reply);
      rows.push({ id: c.id, repeat, attempts, reply, reasons, priced });
      console.info(`${reasons.length ? "FAIL" : "ok  "} ${c.id} #${repeat} (${attempts} ${attempts === 1 ? "attempt" : "attempts"})${reasons.length ? ` — ${reasons.join("; ")}` : ""}\n${reply}\n`);
    }
    const totals = ledger.calls.reduce((s, c) => ({ requests: s.requests + 1, listUsd: s.listUsd + c.listUsd }), { requests: 0, listUsd: 0 });
    const summary = { generations: rows.length, accepted: rows.filter(r => !r.reasons.length).length, recomposed: rows.filter(r => r.attempts > 1).length, withoutPrice: rows.filter(r => !r.priced).map(r => `${r.id} #${r.repeat}`),
      providerCalls: { ...totals, refused: ledger.refused, listUsd: Number(totals.listUsd.toFixed(6)), spentUpperUsd: Number(ledger.spentUpperUsd.toFixed(6)) } };
    console.info(JSON.stringify(summary, null, 2));
    if (process.env.LIVE_REPORT) writeFileSync(process.env.LIVE_REPORT, JSON.stringify({ ...summary, rows }, null, 2));
    expect(rows.filter(r => r.reasons.length).map(r => `${r.id} #${r.repeat}: ${r.reasons.join("; ")}`)).toEqual([]);
  });
});
