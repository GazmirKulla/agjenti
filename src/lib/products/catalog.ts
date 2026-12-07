import { productCurrencyName } from "./currencies";
import type { BusinessWorkflow } from "@/lib/workflows/visual/business-workflow";
import { orderablePrice, priceMode, type PriceMode } from "./pricing";
import { productCurrencies, unitPriceIn } from "@/lib/currency/other-prices";
export type CatalogField = "is_active";
export type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  image_url: string | null;
  /** The gallery in order, each photo with its title; the first is the cover (image_url). */
  photos?: import("./photos").ProductPhoto[];
  source: string;
  external_id: string | null;
  price_amount: number | null;
  currency: string;
  /** fixed, from, range (price_amount–price_max) or request; price_unit: m³, copë… */
  price_mode?: PriceMode;
  price_max?: number | null;
  price_unit?: string | null;
  /** Its own price in other currencies ({"EUR": 25}); see other-prices.ts. */
  other_prices?: unknown;
  business_workflow?: BusinessWorkflow | null;
  is_active: boolean;
  /** What kind of item this is (product, property, vehicle…) and its own fields. */
  item_kind?: string;
  attributes?: Record<string, string | number | boolean | string[]>;
  availability?: "available" | "reserved" | "sold" | "rented";
  /** The product's variants (sizes, lengths…), loaded separately. */
  variants?: import("./variants").ProductVariant[];
  /** Counted stock (see lib/products/stock): off, tracked or unique, and the product's own count. */
  stock_mode?: import("./stock").StockMode;
  /** False when the owner keeps the product for information only. Absent before the column existed. */
  agent_orders?: boolean;
  /** The delivery methods (Porositë → Cilësimet) this product allows; null or absent: every method of the business. */
  fulfillment_method_ids?: string[] | null;
  stock_quantity?: number | null;
  archived_at?: string | null;
  created_at?: string;
  updated_at?: string;
};
/** The longest name and description a product keeps (the same as an import). */
export const PRODUCT_NAME_MAX = 180;
export const PRODUCT_DESCRIPTION_MAX = 4000;
export const productCatalogColumns = "id,name,description,sku,image_url,photos,source,external_id,price_amount,price_mode,price_max,price_unit,currency,is_active,item_kind,attributes,availability,archived_at,created_at,updated_at";
export type Option = { id: string; name: string; description?: string | null; businessWorkflow?: BusinessWorkflow };
/** Comes from the business website's catalog (linked there), not added here. */
export function fromWebsite(p: Pick<ProductRow, "source" | "external_id">) {
  return p.source === "linked" || Boolean(p.external_id);
}
export function catalogStatus(p: ProductRow) {
  return p.archived_at ? "archived" : p.is_active ? "active" : "draft";
}
export const statusNames = {
  archived: "I arkivuar",
  active: "Publik",
  draft: "Draft",
};
export function catalogFilter(
  products: ProductRow[],
  query: string,
  filter: string,
  sort: string,
) {
  const q = query.trim().toLocaleLowerCase();
  return products
    .filter(
      (p) =>
        (!q ||
          [p.name, p.sku, p.description].some((v) =>
            v?.toLocaleLowerCase().includes(q),
          )) &&
        ((filter === "all" && !p.archived_at) ||
          (filter === "imports"
            ? fromWebsite(p)
            : catalogStatus(p) === filter)),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : sort === "price"
          ? (a.price_amount ?? Infinity) - (b.price_amount ?? Infinity)
          : (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    );
}
/** Albanian grouping: a no-break space between thousands and a comma before decimals ("1 290", "12,50"). */
const amountText = (amount: number) => {
  const [whole, decimal] = amount.toFixed(2).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}${decimal === "00" ? "" : "," + decimal}`;
};
/**
 * The business's own prices in other currencies, as shown next to the main one: "Nga 25 €" (the lowest of the
 * active variants, "Nga" when they differ), or "25 €"; empty when it has none. Never converted.
 */
export function otherPricesText(product: Pick<ProductRow, "price_amount" | "price_mode" | "currency" | "other_prices" | "variants">): string {
  const pricing = { currency: product.currency, basePrice: orderablePrice({ price_amount: product.price_amount, currency: product.currency, price_mode: product.price_mode }), otherPrices: product.other_prices };
  const variants = (product.variants ?? []).filter(v => v.is_active);
  return productCurrencies(pricing, variants).slice(1).flatMap(code => {
    const prices = (variants.length ? variants.map(v => unitPriceIn(pricing, v, code)) : [unitPriceIn(pricing, undefined, code)]).filter((p): p is number => p !== null);
    if (!prices.length) return [];
    const min = Math.min(...prices);
    return [productMoney(min, code, { mode: new Set(prices).size > 1 || prices.length < Math.max(variants.length, 1) ? "from" : "fixed" })];
  }).join(" · ");
}
/** The main price with the other currencies' after it: "Nga 2 200 Lekë · Nga 25 €". */
export function productPriceText(product: Pick<ProductRow, "price_amount" | "price_mode" | "price_max" | "price_unit" | "currency" | "other_prices" | "variants">) {
  const main = productMoney(product.price_amount, product.currency, { mode: product.price_mode, max: product.price_max, unit: product.price_unit });
  const others = otherPricesText(product);
  return others ? `${main} · ${others}` : main;
}
/** "70 000–80 000 Lekë / m³", "Nga 500 Lekë", "Sipas kërkesës".
 * Deterministic across Node and browsers whose ICU currency data differs. */
export function productMoney(amount: number | null, currency: string, price?: { mode?: string | null; max?: number | null; unit?: string | null }) {
  const mode = priceMode(price?.mode);
  if (mode === "request") return "Sipas kërkesës";
  if (amount == null || !Number.isFinite(amount)) return "Pa çmim";
  const name = productCurrencyName(currency);
  const unit = price?.unit?.trim() ? ` / ${price.unit.trim()}` : "";
  const max = mode === "range" && price?.max != null && Number.isFinite(price.max) && price.max !== amount ? `–${amountText(price.max)}` : "";
  return `${mode === "from" ? "Nga " : ""}${amountText(amount)}${max} ${name}${unit}`;
}
