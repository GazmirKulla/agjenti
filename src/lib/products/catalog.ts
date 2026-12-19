import { productCurrencyName } from "./currencies";
import type { BusinessWorkflow } from "@/lib/workflows/visual/business-workflow";
import { effectivePrice, otherEffectivePrices } from "./effective-price";
import { priceMode, type PriceMode } from "./pricing";
export type CatalogField = "is_active" | "variant_price_display";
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
  /** The product's own way of selling or link; null follows the business (see selling.ts). */
  selling?: import("./selling").ProductSelling | null;
  /** How the agent tells its variants' prices when they are more than three: each or range; null automatic (see variants.ts). */
  variant_price_display?: "each" | "range" | null;
  /** A linked product's own choices, only as they are named (see namedChoiceFields). */
  external_spec?: { options: { key: string; label: string }[] } | null;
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
export const productCatalogColumns = "id,name,description,sku,image_url,photos,source,external_id,price_amount,price_mode,price_max,price_unit,currency,is_active,item_kind,attributes,availability,archived_at,created_at,updated_at,variant_price_display";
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
          ? (effectivePrice(a, a.variants).price_amount ?? Infinity) - (effectivePrice(b, b.variants).price_amount ?? Infinity)
          : (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    );
}
/** Albanian grouping: a no-break space between thousands and a comma before decimals ("1 290", "12,50"). */
const amountText = (amount: number) => {
  const [whole, decimal] = amount.toFixed(2).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}${decimal === "00" ? "" : "," + decimal}`;
};
type PricedRow = Pick<ProductRow, "price_amount" | "price_mode" | "price_max" | "price_unit" | "currency" | "other_prices" | "variants">;
/** The business's own prices in other currencies, as shown next to the main one ("25–30 €"); empty when it has none. */
export function otherPricesText(product: Omit<PricedRow, "price_max" | "price_unit">): string {
  return otherEffectivePrices(product, product.variants).map(p => productMoney(p.price_amount, p.currency, { mode: p.price_mode, max: p.price_max })).join(" · ");
}
/** The price with the other currencies' after it, from the variants on sale: "2 200–2 700 Lekë · 25–30 €". */
export function productPriceText(product: PricedRow) {
  const price = effectivePrice(product, product.variants);
  const main = productMoney(price.price_amount, product.currency, { mode: price.price_mode, max: price.price_max, unit: product.price_unit });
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
