/**
 * Product stock, optional per business. One module for the rules every surface shares: the product
 * form, the catalog list, the agent's catalog projection and the order check all read stock through
 * these functions, so what the owner sees as "the agent will say" is what the agent receives.
 * Counting itself (orders taking and releasing stock) happens in the database (sync_order_stock).
 */
export type StockMode = "off" | "tracked" | "unique";
/** in_stock / out, and "low" for a product some of whose choices ran out (the catalog list only). */
export type StockState = "in_stock" | "low" | "out";

export const stockModes: readonly StockMode[] = ["off", "tracked", "unique"];
export const MAX_STOCK = 10_000_000;
export const stockModeLabels: Record<StockMode, string> = { off: "Nuk ndiqet", tracked: "Ndiqet sipas sasisë", unique: "Copë unike" };
/**
 * The business's stock rule is fixed, not a setting: an order takes stock when it is confirmed and gives it back when it
 * is refused, fails or is deleted (sync_order_stock reads businesses.stock_settings, whose default says the same). The
 * agent tells a customer only "in stock" or "out of stock", never a count.
 */
export const STOCK_ORDER_RULE = "Sasia ulet kur konfirmohet porosia. Nëse porosia refuzohet, dështon ose fshihet, rikthehet vetë.";

/** Stock is counted when the owner typed a count: a blank count is not counted; unique stays a choice of its own. */
export function stockModeFor(choice: unknown, quantities: readonly (number | null)[]): StockMode {
  if (choice === "unique") return "unique";
  return quantities.some(quantity => quantity !== null) ? "tracked" : "off";
}

/** A count the owner typed: blank is no count, anything else must be a number from 0 up. */
export function parseStockQuantity(raw: unknown): { quantity: number | null } | { error: string } {
  const text = typeof raw === "string" ? raw.trim() : raw === null || raw === undefined ? "" : String(raw);
  if (!text) return { quantity: null };
  const quantity = Number(text.replace(",", "."));
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > MAX_STOCK) return { error: "Sasia duhet të jetë një numër nga 0 e lart." };
  return { quantity: Math.round(quantity * 1000) / 1000 };
}

type Counted = { stock_mode?: string | null; stock_quantity?: number | null; source?: string | null };
/** Whether this product's stock is counted here (the business website owns a linked product's stock). */
export function countsStock(product: Counted) {
  return (product.stock_mode === "tracked" || product.stock_mode === "unique") && product.source !== "linked";
}
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The count that applies: the variant's own, else the product's; null when nothing is counted. */
export function effectiveQuantity(product: Counted, variant?: { stock_quantity?: number | null } | null): number | null {
  if (!countsStock(product)) return null;
  if (variant && finite(variant.stock_quantity)) return variant.stock_quantity;
  return finite(product.stock_quantity) ? product.stock_quantity : null;
}

export function stockState(quantity: number | null): StockState | null {
  if (quantity === null) return null;
  return quantity <= 0 ? "out" : "in_stock";
}

/** The stock fact the agent receives: "në gjendje" or "ka mbaruar", never the count. Null when not counted. */
export function stockFact(quantity: number | null): string | null {
  const state = stockState(quantity);
  return state === null ? null : state === "out" ? "ka mbaruar" : "në gjendje";
}

/**
 * The product's own stock fact for the agent. Without variants it is the product's count. With
 * variants each choice gets its own fact next to it (see the catalog projection); the product then
 * says only whether any choice is left, and nothing when some choice is not counted at all.
 */
export function productStockFact(product: Counted & { price_unit?: string | null },
  variants: readonly { stock_quantity?: number | null; is_active?: boolean }[]): string | null {
  if (!countsStock(product)) return null;
  const active = variants.filter(v => v.is_active !== false);
  if (!active.length) return stockFact(effectiveQuantity(product));
  const quantities = active.map(v => effectiveQuantity(product, v));
  if (quantities.some(q => q === null)) return null;
  const counted = quantities as number[];
  if (counted.every(q => q <= 0)) return "ka mbaruar";
  return counted.some(q => q <= 0) ? "në gjendje vetëm për disa zgjedhje" : "në gjendje";
}

/** Server check before an order: enough stock for this quantity of the chosen variant (or the product). */
/**
 * Whether the business's counted stock covers a quantity the customer asked about, without the count itself:
 * enough when the product (or, with variants, at least one of them) has that many, not_enough when none has,
 * not_counted when the business does not count this product's stock (nothing is claimed then).
 */
export function stockSufficiency(product: Counted, variants: readonly { stock_quantity?: number | null }[], quantity: number): "enough" | "not_enough" | "not_counted" {
  const counts = (variants.length ? variants.map(variant => effectiveQuantity(product, variant)) : [effectiveQuantity(product)]);
  if (counts.every(count => count === null)) return "not_counted";
  return counts.some(count => count !== null && count >= quantity) ? "enough" : "not_enough";
}

export function hasStockFor(product: Counted, variant: { stock_quantity?: number | null } | null | undefined, quantity: number): boolean {
  const available = effectiveQuantity(product, variant);
  return available === null || available >= quantity;
}

/**
 * The catalog list's state for a product: "out" when nothing counted is left, "low" when some choice is out,
 * else "in_stock"; null when nothing is counted.
 */
export function catalogStockState(product: Counted, variants: readonly { stock_quantity?: number | null; is_active?: boolean }[]): StockState | null {
  if (!countsStock(product)) return null;
  const active = variants.filter(v => v.is_active !== false);
  const quantities = (active.length ? active.map(v => effectiveQuantity(product, v)) : [effectiveQuantity(product)]).filter((q): q is number => q !== null);
  if (!quantities.length) return null;
  if (quantities.every(q => q <= 0)) return "out";
  return quantities.some(q => q <= 0) ? "low" : "in_stock";
}
export const stockStateLabels: Record<StockState, string> = { in_stock: "Në gjendje", low: "Disa zgjedhje mbaruan", out: "Ka mbaruar" };

/** One recorded stock change (stock_movements); read on the server by lib/products/stock-history. */
export type StockMovement = {
  id: string; product_id: string; variant_id: string | null; order_id: string | null; delta: number; quantity_after: number | null;
  reason: "order" | "order_release" | "adjustment" | "tracking_start"; created_at: string;
};
export const stockReasonLabels: Record<StockMovement["reason"], string> = {
  order: "Porosi", order_release: "Porosia u lirua", adjustment: "Ndryshim dorazi", tracking_start: "Fillimi i ndjekjes",
};

