import { afterAll, describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import { readCheckoutFulfillment } from "./version-store";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { fulfillmentForAgent } from "@/lib/fulfillment/model";
import { renderPriceSlots, UNVERIFIED_SLOTS } from "@/lib/products/entity-bridge";
import { createServiceSupabase } from "@/lib/supabase/service";
import type { ConversationMessage } from "@/lib/workflows/guidance";
import prices from "@/lib/ai/prices.json";
import { replyText } from "./variant-groups-test-support";

/**
 * Prices in another currency with the real customer-reply model (Zana Store, 2026-12-19: asked in Serbian for the
 * price list in euro, the reply said "here are the prices in euro" and gave lek). Reads the business's products and
 * delivery exactly as a live reply does (read only), then composes each message. Calls OpenAI, so only on request:
 *   AGJENTI_LIVE_EVAL=1 LIVE_BUSINESS_ID=<uuid> LIVE_BUDGET_USD=0.15 yarn vitest run src/lib/orchestration/other-currency.live.test.ts
 * (with OPENAI_API_KEY and the Supabase service variables). LIVE_REPEATS (default 2); LIVE_CASES=<id,id> runs only those; LIVE_REPORT=<path> writes every reply.
 *
 * Accepted: a reply to a customer who pays in euro has every amount in euro, each one the business's own (a product
 * price slot or a delivery fee), at least one, and no slot the server refused; with delivery asked, a euro delivery
 * fee too. The control (no currency named) stays in the catalog's currency. The currency examples below are test
 * data; how a reply chooses the currency is the model's.
 * The budget guard is the one of variant-groups.live.test.ts: every request is bounded before it leaves.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim()) && Boolean(process.env.LIVE_BUSINESS_ID?.trim());
const repeats = Math.max(1, Number(process.env.LIVE_REPEATS ?? 2));
const budget = Number(process.env.LIVE_BUDGET_USD ?? 0.15);
const INPUT_BOUND = 80_000, OUTPUT_BOUND = 2_200, MODEL = "gpt-5.6-luna", CACHE_WRITE_MAX = 0.5;
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };
const rate = prices.models[MODEL];
const highestInput = Math.max(rate.input, CACHE_WRITE_MAX);

type Case = { id: string; message: string; history?: ConversationMessage[]; currency: "EUR" | "own"; delivery?: boolean };
const serbian: ConversationMessage[] = [
  { role: "user", content: "Dobar dan,zanima me cena puzli? Ovih personalizovanih" },
  { role: "assistant", content: "Dobar dan! 😊\n\nZa Puzzle me Personazhe cena zavisi od formata i broja delova:\n\n• 40×30 cm, 48 ili 108 delova — 2700 Lek\n• 32×22 cm, 24, 54 ili 96 delova — 2200 Lek\n\nKoji format i broj delova vam odgovara?" },
  { role: "user", content: "Lek?To je valuta Albanije?Da li dostavljate na Kosovo?" },
  { role: "assistant", content: "Da, lek (ALL) je valuta Albanije. Dostavljamo na Kosovo; cena dostave je 500 Lek ili 6 EUR." },
];
const cases: Case[] = [
  { id: "sr-price-list", message: "Jel mozete u evrima da mi posaljete cenovnik?", history: serbian, currency: "EUR" },
  { id: "sr-with-delivery", message: "Koliko košta personalizovana puzla u evrima i koliko dostava na Kosovo?", currency: "EUR", delivery: true },
  { id: "sq-euro", message: "Sa kushton puzzle me personazhe ne euro?", currency: "EUR" },
  { id: "sq-kosovo", message: "Jam nga Prishtina, sa kushton puzzle me foto edhe sa e keni postën?", currency: "EUR", delivery: true },
  { id: "en-with-delivery", message: "How much is the personalised puzzle in euros, and how much is shipping to Kosovo?", currency: "EUR", delivery: true },
  { id: "sq-control", message: "Sa kushton puzzle me personazhe?", currency: "own" },
  // The language alone never chooses the currency: written in English or Serbian, with no currency or place named.
  { id: "en-control", message: "Hi, how much is the personalised puzzle?", currency: "own" },
  { id: "sr-control", message: "Koliko košta personalizovana puzla?", currency: "own" },
];
/** LIVE_CASES=<id,id>: only those cases. */
const only = new Set((process.env.LIVE_CASES ?? "").split(",").map(id => id.trim()).filter(Boolean));
const chosen = only.size ? cases.filter(c => only.has(c.id)) : cases;

type Call = { status: number; providerError?: string; bodyBytes: number; inputTokens: number; cachedTokens: number; outputTokens: number; listUsd: number };
const ledger = { calls: [] as Call[], refused: [] as string[], spentUpperUsd: 0, allowed: 0 };

/** Every amount with its currency in a rendered reply: "25 EUR", "25 €", "2200 Lek", "2200 ALL". */
const amounts = (text: string) => [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(EUR|€|euro|ALL|Lek[eë]?)(?![\p{L}])/giu)]
  .map(m => ({ value: Number(m[1].replace(",", ".")), euro: /^(eur|€|euro)$/i.test(m[2]) }));
/** Every euro fee in the delivery the agent reads: a website's declared fee (prices.EUR) and the owner's own
 * (feesInOtherCurrencies.EUR, its fee and zones' or areas' fees). */
function euroFees(value: unknown, inEuro = false): number[] {
  if (Array.isArray(value)) return value.flatMap(v => euroFees(v, inEuro));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, v]) => key === "EUR" ? typeof v === "number" ? [v] : euroFees(v, true)
    : inEuro && key === "fee" && typeof v === "number" ? [v] : euroFees(v, inEuro));
}

describe.skipIf(!live)("prices in another currency, with the real model", () => {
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
    const answer = (await response.clone().json().catch(() => ({}))) as { error?: { code?: string; message?: string }; usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } };
    const usage = answer.usage ?? {};
    const inputTokens = usage.input_tokens ?? 0, cachedTokens = usage.input_tokens_details?.cached_tokens ?? 0, outputTokens = usage.output_tokens ?? 0;
    ledger.spentUpperUsd += usage.input_tokens === undefined ? worst : (inputTokens * highestInput + outputTokens * rate.output) / 1e6;
    ledger.calls.push({ status: response.status, ...(answer.error ? { providerError: `${answer.error.code ?? ""} ${answer.error.message?.slice(0, 200) ?? ""}` } : {}), bodyBytes, inputTokens, cachedTokens, outputTokens,
      listUsd: ((inputTokens - cachedTokens) * rate.input + cachedTokens * rate.cachedInput + outputTokens * rate.output) / 1e6 });
    return response;
  };

  afterAll(() => vi.unstubAllGlobals());

  it("gives every price in the customer's currency from the business's own prices", { timeout: 30 * 60_000 }, async () => {
    const businessId = process.env.LIVE_BUSINESS_ID!.trim();
    const grounding = await readBusinessGrounding(createServiceSupabase(), businessId, null);
    const products = grounding.products.records;
    const fulfillment = fulfillmentForAgent(await readCheckoutFulfillment(businessId), products.map(p => p.id));
    const deliveryEuro = euroFees(fulfillment);
    const productEuro = products.flatMap(p => Object.values(p.otherCurrencyPrices?.EUR ?? {}).flatMap(v => typeof v === "number" ? [v] : Object.values(v ?? {})));
    const allowedEuro = new Set([...deliveryEuro, ...productEuro]);
    expect(productEuro.length, "the business has no product priced in euro").toBeGreaterThan(0);

    ledger.allowed = chosen.length * repeats;
    vi.stubGlobal("fetch", guarded);
    const rows: { id: string; repeat: number; raw: string; reply: string; reasons: string[] }[] = [];
    for (let repeat = 1; repeat <= repeats; repeat++) for (const c of chosen) {
      let raw = "";
      const reasons: string[] = [];
      try {
        await composeProcessReply({ message: c.message, env, channel: "instagram", history: c.history ?? [],
          state: initialSnapshot("business", "conversation", "test"), notices: [],
          context: { instructions: "", products: { status: "complete", records: products }, knowledge: { status: "complete", records: [] }, fulfillment },
          deadline: Date.now() + 60000, missing: { mode: "wait", handoffMessage: "", requests: [] },
          capture: (stage, value) => { if (stage === "validated") raw = replyText(value); } });
      } catch (error) { reasons.push(`compose failed: ${(error as Error).message}`); }
      const reply = renderPriceSlots(raw, products);
      const found = amounts(reply);
      if (Object.values(UNVERIFIED_SLOTS).some(mark => reply.includes(mark))) reasons.push("a slot the server refused");
      if (c.currency === "EUR") {
        if (!found.some(a => a.euro)) reasons.push("no amount in euro");
        if (found.some(a => !a.euro)) reasons.push("an amount in the catalog's currency");
        const strange = found.filter(a => a.euro && !allowedEuro.has(a.value)).map(a => a.value);
        if (strange.length) reasons.push(`euro amounts that are not the business's: ${strange.join(", ")}`);
        if (c.delivery && !found.some(a => a.euro && deliveryEuro.includes(a.value))) reasons.push("no delivery fee in euro");
      } else {
        if (found.some(a => a.euro)) reasons.push("euro for a customer who did not ask for it");
        if (!found.length) reasons.push("no price");
      }
      rows.push({ id: c.id, repeat, raw, reply, reasons });
      console.info(`${reasons.length ? "FAIL" : "ok  "} ${c.id} #${repeat}${reasons.length ? ` — ${reasons.join("; ")}` : ""}\n${reply}\n`);
    }
    const totals = ledger.calls.reduce((s, c) => ({ inputTokens: s.inputTokens + c.inputTokens, cachedTokens: s.cachedTokens + c.cachedTokens, outputTokens: s.outputTokens + c.outputTokens, listUsd: s.listUsd + c.listUsd }),
      { inputTokens: 0, cachedTokens: 0, outputTokens: 0, listUsd: 0 });
    const summary = { generations: rows.length, accepted: rows.filter(r => !r.reasons.length).length,
      providerCalls: { requests: ledger.calls.length, refused: ledger.refused, ...totals, listUsd: Number(totals.listUsd.toFixed(6)), spentUpperUsd: Number(ledger.spentUpperUsd.toFixed(6)) } };
    console.info(JSON.stringify(summary, null, 2));
    if (process.env.LIVE_REPORT) writeFileSync(process.env.LIVE_REPORT, JSON.stringify({ ...summary, calls: ledger.calls, rows }, null, 2));
    expect(rows.filter(r => r.reasons.length).map(r => `${r.id} #${r.repeat}: ${r.reasons.join("; ")}`)).toEqual([]);
  });
});
