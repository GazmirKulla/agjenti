import { readFileSync } from "node:fs";
import path from "node:path";
import type { ModelCall } from "@/lib/benchmark/observation";

/**
 * USD per million tokens, per model, as the provider bills it. Kept in src/lib/ai/prices.json (shared with production budgets) and filled by a person
 * from the provider's price list: the benchmark never invents a price. A call to a model without a price makes the
 * cost unknown (null), which reports say.
 */
export type Price = { input: number; cachedInput: number; output: number };
export type PriceTable = Record<string, Price>;

export function loadPrices(file = path.resolve(__dirname, "../src/lib/ai/prices.json")): PriceTable {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { models?: Record<string, Price> };
    return Object.fromEntries(Object.entries(raw.models ?? {}).filter(([, p]) => [p.input, p.cachedInput, p.output].every(n => typeof n === "number" && n >= 0)));
  } catch { return {}; }
}

/** The cost of the calls, or null when one of the models has no price. Replayed calls cost nothing. */
export function costOf(calls: readonly ModelCall[], prices: PriceTable): number | null {
  let total = 0;
  for (const call of calls) {
    if (call.replayed) continue;
    const price = prices[call.model] ?? prices[call.model.replace(/-\d{4}-\d{2}-\d{2}$/, "")];
    if (!price) return null;
    total += ((call.inputTokens - call.cachedTokens) * price.input + call.cachedTokens * price.cachedInput + call.outputTokens * price.output) / 1e6;
  }
  return total;
}

/** An estimate before a live run: calls per turn as recorded, tokens as recorded, at the given price. Null without data. */
export function estimateCost(recorded: { tokensIn: number; tokensOut: number }[], price: Price | undefined): number | null {
  if (!price || !recorded.length) return null;
  return recorded.reduce((sum, call) => sum + (call.tokensIn * price.input + call.tokensOut * price.output) / 1e6, 0);
}
