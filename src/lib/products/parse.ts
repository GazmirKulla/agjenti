import { itemKind as kindOf, parseAttributes, parseAvailability, type Availability } from "@/lib/items/kinds";
import { askFields, attributeFields, variantFields, type BusinessField } from "@/lib/items/fields";
import { MAX_CHOICES, parseVariants, splitChoices, type ProductVariant } from "./variants";
import { MAX_PRICE, priceMode, type PriceMode } from "./pricing";
import { parseStockQuantity, stockModeFor, type StockMode } from "./stock";
import { parseSelling, type ProductSelling } from "./selling";
import { parseProductPhotos, type ProductPhoto } from "./photos";
import { productCurrencyLabel } from "./currencies";

export type ParsedProductFields = {
  name: string;
  description: string | null;
  sku: string | null;
  imageUrl: string | null;
  /** The ordered gallery with titles; null when the form does not carry it (keep what is stored, or use imageUrl). */
  photos: ProductPhoto[] | null;
  price: number | null;
  /** Null when the form does not carry the price mode: keep what is stored. */
  priceMode: PriceMode | null;
  priceMax: number | null;
  priceUnit: string | null;
  currency: string;
  /** The fixed price in other currencies ({"EUR": 30}); undefined when the form does not carry them: keep what is stored. */
  otherPrices?: Record<string, number>;
  /** Undefined when the form does not carry the field: keep what is stored. */
  /** Undefined when the form does not carry the field: keep what is stored. */
  isActive: boolean;
  /** Whether the agent takes orders for the product; null when the form does not carry the setting: keep what is stored. */
  agentOrders: boolean | null;
  /** Null when the form does not carry the kind (e.g. an assistant edit): keep what is stored. */
  itemKind: string | null;
  /** Descriptive fields, and for each variant field the list of values the customer chooses from. */
  attributes: Record<string, string | number | boolean | string[]>;
  availability: Availability;
  /** Null when the form does not carry the variant table: keep the stored variants. */
  variants: ProductVariant[] | null;
  /** Null when the form does not carry the stock section: keep what is stored. */
  stock: ParsedStock | null;
  /** The delivery methods the product allows: null for every method, undefined when the form does not carry the
   * choice (keep what is stored). The ids are checked against the business's methods when saving. */
  fulfillmentMethodIds?: string[] | null;
  /** How the product is sold when it differs from the business; null follows it, undefined when the form does not carry it. */
  selling?: ProductSelling | null;
  /** How the agent tells the variants' prices (each or range); null automatic, undefined when the form does not carry it. */
  variantPriceDisplay?: "each" | "range" | null;
};
export type ParsedStock = { mode: StockMode; quantity: number | null; variants: { options: Record<string, string>; quantity: number | null }[] };

/**
 * The stock section of the product form: the product's count, each variant's own count, and whether it is a unique
 * piece. Stock is counted exactly when a count was typed (stockModeFor); a blank form does not count stock.
 */
export function parseStockForm(form: FormData): { stock: ParsedStock | null } | { error: string } {
  if (!form.has("stock_mode")) return { stock: null };
  const choice = String(form.get("stock_mode"));
  const product = parseStockQuantity(form.get("stock_quantity"));
  if ("error" in product) return product;
  let raw: unknown = [];
  try { raw = JSON.parse(String(form.get("variant_stock_json") ?? "[]")); } catch { return { error: "Stoku i varianteve nuk është i vlefshëm." }; }
  if (!Array.isArray(raw) || raw.length > 100) return { error: "Stoku i varianteve nuk është i vlefshëm." };
  const variants: ParsedStock["variants"] = [];
  for (const item of raw) {
    const row = item && typeof item === "object" ? item as { options?: unknown; quantity?: unknown } : {};
    if (!row.options || typeof row.options !== "object" || Array.isArray(row.options)) return { error: "Stoku i varianteve nuk është i vlefshëm." };
    const quantity = parseStockQuantity(row.quantity);
    if ("error" in quantity) return quantity;
    variants.push({ options: Object.fromEntries(Object.entries(row.options as Record<string, unknown>).map(([key, value]) => [key, String(value ?? "").trim().replace(/\s+/g, " ")])), quantity: quantity.quantity });
  }
  const mode = stockModeFor(choice, [product.quantity, ...variants.map(v => v.quantity)]);
  if (mode === "unique" && product.quantity === null) return { error: "Një copë unike është ose në shitje ose e shitur." };
  return { stock: { mode: mode as StockMode, quantity: mode === "off" ? null : product.quantity, variants: mode === "tracked" ? variants : [] } };
}

export function parseProductForm(
  form: FormData,
  opts?: { requirePrice?: boolean; fields?: BusinessField[] },
): ParsedProductFields | { error: string } {
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2)
    return { error: "Vendos emrin e produktit (të paktën 2 karaktere)." };

  const description = String(form.get("description") ?? "").trim() || null;
  const sku = String(form.get("sku") ?? "").trim() || null;

  const imageRaw = String(form.get("image_url") ?? "").trim();
  let imageUrl: string | null = null;
  if (imageRaw) {
    try {
      const url = new URL(imageRaw);
      if (url.protocol !== "http:" && url.protocol !== "https:")
        return { error: "URL e fotos duhet të fillojë me http ose https." };
      imageUrl = url.toString();
    } catch {
      return { error: "URL e fotos nuk është e vlefshme." };
    }
  }

  // The gallery, when the form carries it, decides the cover: image_url is its first photo.
  let photos: ProductPhoto[] | null = null;
  if (form.has("photos_json")) {
    const parsedPhotos = parseProductPhotos(String(form.get("photos_json")));
    if ("error" in parsedPhotos) return parsedPhotos;
    photos = parsedPhotos.photos;
    imageUrl = photos[0]?.url ?? null;
  }

  const mode = form.has("price_mode") ? priceMode(form.get("price_mode")) : null;
  const amount = (key: string) => {
    const text = String(form.get(key) ?? "").trim().replace(",", ".");
    if (!text) return null;
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE ? Math.round(n * 100) / 100 : NaN;
  };
  const requirePrice = opts?.requirePrice ?? false;
  // A price on request has no amount; the other modes keep the amount the owner typed.
  let price = mode === "request" ? null : amount("price");
  if (Number.isNaN(price)) return { error: "Çmimi duhet të jetë numër pozitiv ose zero." };
  if (price === null && mode !== "request" && (requirePrice || mode === "from" || mode === "range"))
    return { error: "Vendos çmimin e produktit." };
  const priceMax = mode === "range" ? amount("price_max") : null;
  if (mode === "range" && (priceMax === null || Number.isNaN(priceMax))) return { error: "Vendos çmimin “deri” si numër." };
  if (priceMax !== null && price !== null && priceMax < price) return { error: "Çmimi “deri” duhet të jetë sa ose më i madh se çmimi “nga”." };
  const priceUnit = String(form.get("price_unit") ?? "").trim().replace(/\s+/g, " ") || null;
  if (priceUnit && priceUnit.length > 20) return { error: "Njësia e çmimit duhet të ketë deri në 20 shkronja (p.sh. m³, copë)." };
  if (price !== null) price = Math.round(price * 100) / 100;

  const currency = String(form.get("currency") ?? "ALL")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency))
    return { error: "Monedha duhet të jetë kodi me 3 shkronja (p.sh. ALL)." };

  // Each is the business's own number, never converted; it applies only to a fixed price (product_price_in).
  let otherPrices: Record<string, number> | undefined;
  if (form.has("other_prices_shown")) {
    otherPrices = {};
    const codes = form.getAll("other_price_currency").map(v => String(v).trim().toUpperCase());
    const amounts = form.getAll("other_price_amount").map(v => String(v).trim().replace(",", "."));
    for (const [index, code] of codes.entries()) {
      const text = amounts[index] ?? "";
      if (!code && !text) continue;
      if (!/^[A-Z]{3}$/.test(code)) return { error: "Zgjidh monedhën e çmimit tjetër." };
      if (code === currency) return { error: `Çmimi në ${productCurrencyLabel(code)} është çmimi kryesor; zgjidh një monedhë tjetër.` };
      if (code in otherPrices) return { error: `Çmimi në ${productCurrencyLabel(code)} është vendosur dy herë.` };
      const value = Number(text);
      if (!text || !Number.isFinite(value) || value < 0 || value > MAX_PRICE) return { error: `Vendos çmimin në ${productCurrencyLabel(code)} si numër pozitiv ose zero.` };
      otherPrices[code] = Math.round(value * 100) / 100;
    }
    if (Object.keys(otherPrices).length > 5) return { error: "Një produkt ka deri në 5 çmime në monedha të tjera." };
    if (mode !== null && mode !== "fixed") otherPrices = {};
  }

  // A product is either public or not (a draft): the editor's one "Publik" switch, or save_mode from the Assistant.
  // A public product is one the agent sells: publishing also ends any older "information only" state.
  const saveMode = form.get("save_mode");
  const isActive = saveMode === "publish" ? true : saveMode === "draft" ? false : form.get("is_active") === "on";
  const agentOrders = isActive && (saveMode === "publish" || form.has("publish_switch")) ? true
    : form.has("agent_orders_shown") ? form.get("agent_orders") === "on" : null;
  const itemKind = form.has("item_kind") ? kindOf(String(form.get("item_kind"))).id : null;
  const parsedAttributes = itemKind ? parseAttributes(itemKind, form, attributeFields(opts?.fields ?? [])) : { attributes: {} };
  if ("error" in parsedAttributes && parsedAttributes.error) return { error: parsedAttributes.error };
  const attributes: ParsedProductFields["attributes"] = { ...parsedAttributes.attributes };
  // The values the customer chooses from, without one variant row per value ("2; 3; 4").
  // The questions the agent asks a customer who orders this product: on when the owner ticks them.
  if (itemKind) for (const field of askFields(opts?.fields ?? [])) if (form.get(`ask_${field.key}`) === "on") attributes[field.key] = true;
  if (itemKind) for (const field of variantFields(opts?.fields ?? [])) {
    if (!form.has(`choices_${field.key}`)) continue;
    const values = splitChoices(String(form.get(`choices_${field.key}`)), field.unit);
    if (values.length > MAX_CHOICES) return { error: `“${field.label}” ka më shumë se ${MAX_CHOICES} vlera.` };
    if (values.length) attributes[field.key] = values;
  }
  const availability = parseAvailability(itemKind ?? "product", form.get("availability"));
  const stock = parseStockForm(form);
  if ("error" in stock) return stock;
  let variants: ProductVariant[] | null = null;
  if (form.has("variants_json")) {
    let raw: unknown;
    try { raw = JSON.parse(String(form.get("variants_json"))); } catch { return { error: "Variantet nuk janë të vlefshme." }; }
    const parsedVariants = parseVariants(raw, opts?.fields ?? []);
    if ("error" in parsedVariants) return parsedVariants;
    variants = parsedVariants.variants;
    if (price === null && mode !== "request" && variants.some(v => v.is_active && v.price_amount === null))
      return { error: "Vendos çmimin e produktit, ose çmimin e çdo varianti në shitje." };
  }

  const selling = form.has("selling_shown") ? parseSelling({ primary: form.get("selling_primary"), secondary: form.get("selling_secondary"), link: form.get("selling_link") }, "product") : null;
  if (selling && "error" in selling) return selling;
  const shownDisplay = form.get("variant_price_display");
  if (form.has("variant_price_display_shown") && shownDisplay && shownDisplay !== "each" && shownDisplay !== "range") return { error: "Zgjedhja e çmimeve të varianteve nuk është e vlefshme." };

  return {
    name,
    description,
    sku,
    imageUrl,
    photos,
    price,
    priceMode: mode,
    priceMax,
    priceUnit,
    currency,
    ...(otherPrices ? { otherPrices } : {}),
    isActive,
    agentOrders,
    itemKind,
    attributes,
    availability,
    variants,
    stock: stock.stock,
    ...(selling ? { selling: selling.selling } : {}),
    ...(form.has("variant_price_display_shown") ? { variantPriceDisplay: shownDisplay === "each" || shownDisplay === "range" ? shownDisplay : null } : {}),
    ...(form.has("fulfillment_shown") ? { fulfillmentMethodIds: form.get("fulfillment_scope") === "some" ? form.getAll("fulfillment_method").map(String) : null } : {}),
  };
}

export function shortenDescription(value: string | null | undefined, max = 120) {
  const text = (value ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}
