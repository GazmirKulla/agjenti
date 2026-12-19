/**
 * A product's prices in currencies other than its own (products.other_prices, product_variants.other_prices and a
 * linked extra's `prices`), e.g. {"EUR": 25} next to 2200 ALL. Each is the business's own number: nothing is
 * converted. An order is in one currency; a price missing in it means the item cannot be ordered in it. The same
 * rule is in the database (product_price_in, order_addon_amount_in), which checks every order.
 */
export type OtherPrices = Record<string, number>;
/** What a price slot in another currency writes ([[price@EUR:id]], [[price@EUR:id:name]]): the product's own price
 * (or its variants' range) and each slot name's, all the business's own numbers in that currency. */
export type CurrencyPrices = { price?: number; price_max?: number; variants?: Record<string, number> };

const MAX_CURRENCIES = 5;
const CODE = /^[A-Z]{3}$/;

/** The stored or declared map, keeping only valid codes (not the product's own) and amounts. */
export function readOtherPrices(raw: unknown, ownCurrency?: string | null): OtherPrices {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: OtherPrices = {};
  for (const [code, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!CODE.test(code) || code === ownCurrency || typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 9_999_999_999.99) continue;
    out[code] = Math.round(value * 100) / 100;
    if (Object.keys(out).length >= MAX_CURRENCIES) break;
  }
  return out;
}

type PricedProduct = { currency: string | null; basePrice: number | null; otherPrices?: unknown };
type PricedVariant = { price_amount: number | null; other_prices?: unknown } | undefined;

/**
 * The unit price (without extras) in `currency`. In the product's own currency: the variant's price, else the
 * product's fixed price. In another: the variant's own price in it; the product's applies only to a variant
 * without its own price (a variant priced apart in lek is not priced by the product's euro). Null when there is none.
 */
export function unitPriceIn(product: PricedProduct, variant: PricedVariant, currency: string): number | null {
  if (currency === product.currency) return variant?.price_amount ?? product.basePrice;
  const own = readOtherPrices(variant?.other_prices, product.currency)[currency];
  if (own !== undefined) return own;
  if (variant && variant.price_amount !== null) return null;
  return product.basePrice === null ? null : readOtherPrices(product.otherPrices, product.currency)[currency] ?? null;
}

/** An extra's price in `currency`: its own price in the product's currency, else its declared price in that one. */
export function addonPriceIn(addon: { price: number; prices?: unknown }, productCurrency: string | null, currency: string): number | null {
  if (currency === productCurrency) return addon.price;
  return readOtherPrices(addon.prices, productCurrency)[currency] ?? null;
}

/** The currencies a product can be ordered in: its own, then every other one it has a price in. */
export function productCurrencies(product: PricedProduct, variants: PricedVariant[] = []): string[] {
  const codes = new Set<string>(Object.keys(readOtherPrices(product.otherPrices, product.currency)));
  for (const v of variants) for (const code of Object.keys(readOtherPrices(v?.other_prices, product.currency))) codes.add(code);
  return [...(product.currency ? [product.currency] : []), ...[...codes].sort()];
}
