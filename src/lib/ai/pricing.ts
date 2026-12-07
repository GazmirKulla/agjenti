import table from "./prices.json";
import type { Usage } from "./usage";

/**
 * USD per million tokens, per model, from src/lib/ai/prices.json: the one price list, filled by a person from the
 * provider's page, shared by production budgets and the benchmark (benchmark/prices.ts). A model without a price has
 * no cost here (null): a budget then refuses rather than guessing.
 */
export type Price = { input: number; cachedInput: number; output: number };
const prices = (table as { models: Record<string, Price> }).models;

export function priceOf(model: string): Price | null {
  return prices[model] ?? prices[model.replace(/-\d{4}-\d{2}-\d{2}$/, "")] ?? null;
}

/** Micro-USD of measured usage, or null when a model has no price. */
export function usageMicroUsd(usage: readonly Usage[]): number | null {
  let total = 0;
  for (const call of usage) {
    const price = priceOf(call.model);
    if (!price) return null;
    total += (call.input - call.cached) * price.input + call.cached * price.cachedInput + call.output * price.output;
  }
  return Math.ceil(total);
}

/**
 * A ceiling for one call before it is sent: every input character counted as a token (tokens are never fewer than
 * a third of the characters, so this over-estimates) and the full output allowance, at the uncached price.
 */
export function estimateMicroUsd(model: string, inputChars: number, maxOutputTokens: number): number | null {
  const price = priceOf(model);
  return price ? Math.max(1, Math.ceil(inputChars * price.input + maxOutputTokens * price.output)) : null;
}
