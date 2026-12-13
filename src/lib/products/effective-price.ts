import { productCurrencies, unitPriceIn } from "@/lib/currency/other-prices";
import { orderablePrice, priceMode, type PriceMode, type ProductPrice } from "./pricing";

/** A variant as its price is read; one that is not for sale (is_active false) never shapes the product's price. */
export type PricedVariant = { price_amount: number | null; other_prices?: unknown; is_active?: boolean };
type Priced = ProductPrice & { other_prices?: unknown };
export type EffectivePrice = { price_amount: number | null; price_mode: PriceMode; price_max: number | null };

const known = (price: number | null): price is number => typeof price === "number" && Number.isFinite(price);
/** One price when they are all the same, their real range when they differ, "from" when one of them is not known. */
function summary(prices: (number | null)[]): EffectivePrice | null {
  const found = prices.filter(known);
  if (!found.length) return null;
  const min = Math.min(...found), max = Math.max(...found);
  return found.length < prices.length ? { price_amount: min, price_mode: "from", price_max: null }
    : min === max ? { price_amount: min, price_mode: "fixed", price_max: null } : { price_amount: min, price_mode: "range", price_max: max };
}

/**
 * The product's price as everyone should read it (the customer's agent, the owner's panel and Assistant): computed from
 * the variants on sale, each with its own price or the product's fixed one. The stored price of a product with variants
 * is often only the cheapest ("from 2200"), and it was told for every variant (Zana Store, 2026-12-10). The stored
 * columns are never changed. A product without priced variants, or priced on request, keeps its own price.
 */
export function effectivePrice(product: Priced, variants: readonly PricedVariant[] = []): EffectivePrice {
  const stored = { price_amount: product.price_amount, price_mode: priceMode(product.price_mode), price_max: product.price_max ?? null };
  const active = variants.filter(v => v.is_active !== false);
  if (stored.price_mode === "request" || !active.some(v => known(v.price_amount))) return stored;
  const base = orderablePrice(product);
  return summary(active.map(v => v.price_amount ?? base)) ?? stored;
}

/** The same summary in each other currency the business prices the product in; nothing is converted. */
export function otherEffectivePrices(product: Priced, variants: readonly PricedVariant[] = []): (EffectivePrice & { currency: string })[] {
  const pricing = { currency: product.currency, basePrice: orderablePrice(product), otherPrices: product.other_prices };
  const active = variants.filter(v => v.is_active !== false);
  return productCurrencies(pricing, active).slice(product.currency ? 1 : 0).flatMap(currency => {
    const price = summary((active.length ? active : [undefined]).map(v => unitPriceIn(pricing, v, currency)));
    return price ? [{ ...price, currency }] : [];
  });
}
