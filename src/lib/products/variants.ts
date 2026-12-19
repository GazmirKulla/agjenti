import type { BusinessField } from "@/lib/items/fields";

/** One choice of a product, e.g. { gjatesia: "120 cm" }, with its own SKU and optional price. */
export type ProductVariant = {
  id?: string;
  /** The website's id of a linked product's variant (extras may be offered for some variants only). */
  external_id?: string | null;
  options: Record<string, string>;
  sku: string | null;
  price_amount: number | null;
  is_active: boolean;
  /** The variant's own count when the product's stock is tracked; null uses the product's count. */
  stock_quantity?: number | null;
  /** Its own price in other currencies ({"EUR": 25}); see other-prices.ts. */
  other_prices?: unknown;
};

export const MAX_VARIANTS = 100;
export const MAX_CHOICES = 40;
/** The values a customer chooses from, kept on the product: attributes.gjatesia = ["2","3","4"]. */
export type ChoiceLists = Record<string, string[]>;
/** Process field id for a variant choice; the order RPC reads options["variant_<key>"]. */
export const variantFieldId = (key: string) => `variant_${key}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanValue = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 60) : "";

/**
 * What each choice of a product is called. A linked product names its own choices (one website code may be "Formati" on
 * a puzzle and "Masa" on a T-shirt), so its names win over the business's fields; any other product uses the fields.
 * Without this the agent read the code itself: "format 2" for a T-shirt size (Zana Store, 2026-12-13).
 */
export function namedChoiceFields(product: { source?: string | null; external_spec?: unknown }, fields: BusinessField[]): BusinessField[] {
  const spec = product.source === "linked" && product.external_spec && typeof product.external_spec === "object" ? product.external_spec as { options?: unknown } : null;
  const own = (Array.isArray(spec?.options) ? spec.options as { key?: unknown; label?: unknown }[] : []).flatMap(o =>
    typeof o?.key === "string" && typeof o.label === "string" && o.label.trim() ? [{ key: o.key, label: o.label.trim() }] : []);
  if (!own.length) return fields;
  return [...fields.filter(f => !own.some(o => o.key === f.key)),
    ...own.map(o => ({ type: "select" as const, variant: true, ...fields.find(f => f.key === o.key), ...o }))];
}

/** "2; 3; 4" or "5x5 | 6x6 cm" → the separate values. A trailing unit the field already
 * names ("10x10 cm" for a field in cm) is dropped so every value is written the same way. */
export function splitChoices(text: string, unit?: string): string[] {
  const suffix = unit?.trim().toLowerCase();
  const values = text.split(/[;|]/).map(part => {
    let value = cleanValue(part);
    if (suffix && value.toLowerCase().endsWith(` ${suffix}`)) value = value.slice(0, -suffix.length).trim();
    return value;
  }).filter(Boolean);
  return [...new Set(values)];
}

/** Every list stored on the product. The order check in the database requires a value from
 * each of them, so all are read, also one whose field the owner has since renamed. */
export function choiceLists(attributes: unknown): ChoiceLists {
  const values = attributes && typeof attributes === "object" ? attributes as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(values).flatMap(([key, list]) =>
    Array.isArray(list) && list.length ? [[key, list.filter((v): v is string => typeof v === "string")]] : []));
}

/** Validates the owner's variant table against the business's variant fields. */
export function parseVariants(raw: unknown, fields: BusinessField[]): { variants: ProductVariant[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "Variantet nuk janë të vlefshme." };
  if (raw.length > MAX_VARIANTS) return { error: `Një produkt mund të ketë deri në ${MAX_VARIANTS} variante.` };
  const keys = fields.filter(f => f.variant).map(f => f.key);
  const seen = new Set<string>();
  const variants: ProductVariant[] = [];
  for (const [index, item] of raw.entries()) {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const source = (row.options && typeof row.options === "object" ? row.options : {}) as Record<string, unknown>;
    const options = Object.fromEntries(keys.flatMap(key => { const value = cleanValue(source[key]); return value ? [[key, value]] : []; }));
    const sku = typeof row.sku === "string" && row.sku.trim() ? row.sku.trim().slice(0, 80) : null;
    const priceText = row.price_amount === null || row.price_amount === undefined ? "" : String(row.price_amount).trim().replace(",", ".");
    if (!Object.keys(options).length) {
      if (!sku && !priceText) continue; // an empty row the owner added and left
      return { error: `Varianti ${index + 1}: zgjidh të paktën një vlerë.` };
    }
    const signature = JSON.stringify(keys.map(k => options[k] ?? null));
    if (seen.has(signature)) return { error: `Varianti ${index + 1} është i njëjtë me një tjetër.` };
    seen.add(signature);
    let price: number | null = null;
    if (priceText) {
      price = Number(priceText);
      if (!Number.isFinite(price) || price < 0 || price > 9999999999.99) return { error: `Varianti ${index + 1}: çmimi duhet të jetë numër pozitiv.` };
      price = Math.round(price * 100) / 100;
    }
    variants.push({ ...(typeof row.id === "string" && uuid.test(row.id) ? { id: row.id } : {}), options, sku, price_amount: price, is_active: row.is_active !== false });
  }
  return { variants };
}

/** The values a customer can choose for each variant field: from the active variant rows,
 * or, when the product has none, from the lists kept on the product. Rows win. */
export function variantChoices(variants: ProductVariant[], fields: BusinessField[], lists: ChoiceLists = {}) {
  const active = variants.filter(v => v.is_active);
  if (!active.length) return Object.entries(lists).flatMap(([key, values]) => {
    const field = fields.find(f => f.key === key) ?? { key, label: key, type: "select" as const, variant: true };
    return values.length ? [{ field, values }] : [];
  });
  return fields.filter(f => f.variant).flatMap(field => {
    const values = [...new Set(active.flatMap(v => v.options[field.key] ? [v.options[field.key]] : []))];
    return values.length ? [{ field, values }] : [];
  });
}

/** "Gjatësia: 2, 3, 4 m; Trashësia: 3, 5 cm" — the lists the agent may tell a customer. */
export function choiceDetails(lists: ChoiceLists, fields: BusinessField[]) {
  const byKey = new Map(fields.map(f => [f.key, f]));
  return Object.entries(lists).filter(([, values]) => values.length).map(([key, values]) => {
    const field = byKey.get(key);
    return `${field?.label ?? key}: ${values.join(", ")}${field?.unit ? ` ${field.unit}` : ""}`;
  }).join("; ");
}

/** The one active variant that matches every chosen value, or undefined. */
export function matchVariant(variants: ProductVariant[], chosen: Record<string, unknown>) {
  const matches = variants.filter(v => v.is_active && Object.entries(v.options).every(([key, value]) => chosen[variantFieldId(key)] === value));
  return matches.length === 1 ? matches[0] : undefined;
}

/** "Gjatësia 80 cm: 500 ALL; Gjatësia 120 cm: 800 ALL" — what the agent may tell a customer. */
/** "120" → "120 cm" when the field has a unit the value does not already carry. */
function withUnit(field: BusinessField | undefined, value: string) {
  return field?.unit && !value.toLowerCase().includes(field.unit.toLowerCase()) ? `${value} ${field.unit}` : value;
}
/** Each active variant's own price by its chosen values ("A3 - 48 copëza" → 2700; "80 cm, Ahu" for two choices),
 * for the server to write where the reply placed that variant's price slot. A variant without a price takes base. */
export function variantPrices(variants: ProductVariant[], fields: BusinessField[], base: number | null | ((variant: ProductVariant) => number | null)): Record<string, number> {
  const byKey = new Map(fields.map(f => [f.key, f]));
  return Object.fromEntries(variants.filter(v => v.is_active).flatMap(v => {
    const price = typeof base === "function" ? base(v) : v.price_amount ?? base;
    const name = Object.entries(v.options).map(([key, value]) => withUnit(byKey.get(key), value)).join(", ");
    return typeof price === "number" && Number.isFinite(price) ? [[name, price]] : [];
  }));
}
const choiceKeys = (variants: ProductVariant[]) => [...new Set(variants.flatMap(v => Object.keys(v.options)))];
/** True when the variants are every combination of the values they list, each once: saying the values per choice
 * then names no variant that does not exist. */
function everyCombination(variants: ProductVariant[]) {
  const keys = choiceKeys(variants);
  if (variants.some(v => keys.some(key => !(key in v.options)))) return false;
  if (new Set(variants.map(v => JSON.stringify(keys.map(key => v.options[key])))).size !== variants.length) return false;
  return keys.reduce((count, key) => count * new Set(variants.map(v => v.options[key])).size, 1) === variants.length;
}
/** Variants that say the same to a customer, split until each part is every combination of its values: by the one
 * choice whose values may vary that leaves the fewest parts. ("S red, M blue" at one price is never "S or M, red or blue".) */
function combinationParts(variants: ProductVariant[]): ProductVariant[][] {
  if (everyCombination(variants)) return [variants];
  const keys = choiceKeys(variants);
  const splits = keys.map(varying => {
    const parts = new Map<string, ProductVariant[]>();
    for (const v of variants) {
      const rest = JSON.stringify(keys.filter(key => key !== varying).map(key => v.options[key] ?? null));
      parts.set(rest, [...(parts.get(rest) ?? []), v]);
    }
    return [...parts.values()];
  });
  const fewest = splits.reduce<ProductVariant[][] | null>((best, parts) => !best || parts.length < best.length ? parts : best, null) ?? [];
  return fewest.flatMap(part => everyCombination(part) ? [part] : part.map(v => [v]));
}
/**
 * The active variants in groups the customer is told together: those with the same key (a price, a stock fact), in
 * the order of their first variant, each group every combination of the values it names. The engine groups by the
 * stored values; how a group is said is the model's, in the customer's language.
 */
export function variantGroups(variants: ProductVariant[], keyOf: (variant: ProductVariant) => string): ProductVariant[][] {
  const groups = new Map<string, ProductVariant[]>();
  for (const v of variants.filter(item => item.is_active)) {
    const key = keyOf(v);
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  return [...groups.values()].flatMap(combinationParts);
}
/** "Formati [A4 - 24 | A4 - 54]" or "Masa [S | M], Ngjyra E kuqe": each choice once, its values in the variants' order.
 * One variant reads as before ("Masa S, Ngjyra E kuqe"). */
export function variantGroupName(group: ProductVariant[], fields: BusinessField[]) {
  const byKey = new Map(fields.map(f => [f.key, f]));
  return choiceKeys(group).map(key => {
    const values = [...new Set(group.flatMap(v => v.options[key] ? [withUnit(byKey.get(key), v.options[key])] : []))];
    const label = byKey.get(key)?.label ?? key;
    return values.length === 1 ? `${label} ${values[0]}` : `${label} [${values.join(" | ")}]`;
  }).join(", ");
}
/**
 * What the agent reads about a product's variants, from one grouping so the two always agree:
 * - details: "Formati [A4 - 24 | A4 - 54] (#1): 2200 ALL; Formati A3 - 48: 2700 ALL", variants with the same price and
 *   the same stock fact in one entry, the price once. The model was told to say them together and did so 1 time in 3
 *   (Zana Store, 2026-12-17); now the data says it.
 * - prices: each variant's own slot name (variantPrices), plus one name per entry of several variants ("#1", the
 *   entry's place), the one price slot that entry is said with: [[price:id:#1]]. A name a variant already uses is
 *   never given to an entry.
 * stock: each choice's stock fact when the business counts it ("ka mbaruar"…), already limited to what customers may know.
 */
export function variantPresentation(variants: ProductVariant[], fields: BusinessField[], base: { price: number | null; currency: string }, stock?: (variant: ProductVariant) => string | null) {
  const priceOf = (v: ProductVariant) => v.price_amount ?? base.price;
  const prices = variantPrices(variants, fields, base.price);
  const spaced = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const taken = new Set(Object.keys(prices).map(spaced));
  const details = variantGroups(variants, v => JSON.stringify([priceOf(v), stock?.(v) ?? null])).map((group, index) => {
    const name = variantGroupName(group, fields);
    const price = priceOf(group[0]);
    const fact = stock?.(group[0]);
    let slot = "";
    if (group.length > 1 && price !== null && Number.isFinite(price)) {
      slot = `#${index + 1}`;
      while (taken.has(spaced(slot))) slot = `#${slot}`;
      taken.add(spaced(slot));
      prices[slot] = price;
    }
    const named = slot ? `${name} (${slot})` : name;
    return `${price === null ? named : `${named}: ${price} ${base.currency}`}${fact ? ` (${fact})` : ""}`;
  }).join("; ");
  return { details, prices };
}
/** The entries of variantPresentation in words. */
export function variantDetails(variants: ProductVariant[], fields: BusinessField[], base: { price: number | null; currency: string }, stock?: (variant: ProductVariant) => string | null) {
  return variantPresentation(variants, fields, base, stock).details;
}

export function variantLabel(options: Record<string, string>, fields: BusinessField[]) {
  const byKey = new Map(fields.map(f => [f.key, f]));
  return Object.entries(options).map(([key, value]) => `${byKey.get(key)?.label ?? key}: ${withUnit(byKey.get(key), value)}`).join(" · ");
}

/** How the customer agent tells a product's variant prices: the owner's choice (products.variant_price_display). */
export type VariantPriceDisplay = "each" | "range";
export const VARIANT_PRICE_DISPLAYS: readonly VariantPriceDisplay[] = ["each", "range"];
/** Up to this many different prices the agent always gives each one (owner's decision, 19 Dec): a few lines read
 * easily, and a range hides what each costs (Zana Store: "2200–2700 Lek" for two formats). The owner's choice only
 * applies above it, and the product form shows it only then. */
export const EACH_PRICE_UP_TO = 3;
/** How many different prices the product's active variants are sold at (a variant without its own takes `base`). */
export function distinctVariantPrices(variants: readonly { price_amount: number | null; is_active?: boolean | null }[], base: number | null) {
  return new Set(variants.filter(v => v.is_active !== false).map(v => v.price_amount ?? base).filter((price): price is number => price !== null && Number.isFinite(price))).size;
}
/** The way that applies to a product whose variants have `distinctPrices` different prices; null when they share one. */
export function variantPriceDisplay(chosen: unknown, distinctPrices: number): VariantPriceDisplay | null {
  if (distinctPrices < 2) return null;
  if (distinctPrices <= EACH_PRICE_UP_TO) return "each";
  return chosen === "each" ? "each" : "range";
}
