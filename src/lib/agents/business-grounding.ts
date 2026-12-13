import type { SupabaseClient } from "@supabase/supabase-js";
import { messageUnderstanding } from "@/lib/conversations/understanding/context";
import { matchingCatalogNames } from "@/lib/products/match-name";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { rankKnowledge } from "@/lib/catalogs/source-ranking";
import { attributeDetails } from "@/lib/items/kinds";
import { attributeFields, productAskFields, readBusinessFields, type BusinessField } from "@/lib/items/fields";
import { effectiveSelling, readProductSelling, readSelling, sellsBy, type ProductSelling, type Selling, type SellingMode } from "@/lib/products/selling";
import { choiceDetails, choiceLists, namedChoiceFields, variantDetails, variantPrices, type ProductVariant } from "@/lib/products/variants";
import { effectivePrice } from "@/lib/products/effective-price";
import { customerPriceText, orderablePrice } from "@/lib/products/pricing";
import { addonPriceIn, productCurrencies, unitPriceIn } from "@/lib/currency/other-prices";
import type { LinkedSpec } from "@/lib/integrations/linked-catalog";
import { productPhotos } from "@/lib/products/photos";
import { defaultStockSettings, effectiveQuantity, productStockFact, readStockSettings, stockFact, type StockSettings } from "@/lib/products/stock";

export type ReadStatus = "complete" | "partial" | "no_match" | "unavailable" | "unsupported" | "unverified";
/** Evidence from a server-authorized read, never an execution permission or a cache. */
export type GroundedRead<T> = {
  source: "products" | "booking_services" | "knowledge_entries" | "catalog_sections";
  businessId: string;
  status: ReadStatus;
  reason?: string;
  retrievedAt: string;
  total: number | null;
  records: T[];
};
/** values: what the customer can choose from; absent when the customer gives it freely. valuesTotal: how many values a long list has, also when it was shortened. */
export type ProductPersonalization = { label: string; type: BusinessField["type"] | "date" | "file"; required: boolean; values?: string[]; valuesTotal?: number };
export type GroundedSelling = { primary: SellingMode; secondary?: SellingMode; link?: string };
export type GroundedProduct = ReferenceProduct & { description?: string | null;
  /** The item's own fields in words, e.g. "Sipërfaqja: 120 m²; Dhomat: 2+1". */
  details?: string;
  /** The choices the customer must make, with their prices, e.g. "Gjatësia 80 cm: 500 ALL; Gjatësia 120 cm: 800 ALL". */
  variants?: string;
  /** Each variant's price by its name in variants, for a variant price slot [[price:id:name]]. */
  variantPrices?: Record<string, number>;
  /** Without variant rows: the values listed on the product that the customer chooses from, e.g. "Gjatësia: 2, 3, 4 m". */
  choices?: string;
  /** What else the customer chooses or gives for the product besides its variants (a theme, a color, a text, a photo). */
  personalization?: ProductPersonalization[];
  /** A website product's paid extras with their price, e.g. "Bazë mbështetëse: +400 ALL (vetëm për A4 - 24 copëza)". Part of the order only when the customer chooses one. */
  extras?: string;
  /**
   * The business's own prices in other currencies, e.g. "EUR: Formati A4: 25; Formati A3: 30; Kompozim: +6". The order
   * is in one currency: in one of these only when the customer pays in it. Never converted: an item without a price
   * here cannot be ordered in that currency.
   */
  otherCurrencies?: string;
  /** Present only when the item is not simply available (reserved or rented); sold items are never read. */
  availability?: "reserved" | "rented";
  /** Only for counted stock, already limited by the business's display setting: "në gjendje", "ka mbaruar"… Never a raw count unless the business shows exact counts. */
  stock?: string;
  /** How it is sold, when the business or the product says it: the way the agent leads to and the second one (see products/selling.ts). */
  selling?: GroundedSelling;
  /** Present only when the owner keeps the product for information only: the agent never takes an order for it. */
  ordering?: "information_only";
  /** The product's photos in order, by their titles, e.g. "1. Kopertina: Bllokues automatik; 2. Rezistent ndaj ujit – IP67". */
  photos?: string };
const baseProductColumns = "id,name,sku,description,price_amount,price_mode,price_max,price_unit,currency,item_kind,attributes,availability";
const productColumns = `${baseProductColumns},source,stock_mode,stock_quantity,agent_orders,external_spec,image_url,photos,other_prices`;
type Extras = { fields: BusinessField[]; variants: Map<string, ProductVariant[]>; stock: StockSettings; selling: Selling | null; sellings: Map<string, ProductSelling> };
const noExtras: Extras = { fields: [], variants: new Map(), stock: defaultStockSettings, selling: null, sellings: new Map() };
const groundedSelling = (selling: Selling | null): { selling?: GroundedSelling } => selling ? { selling: { primary: selling.primary,
  ...(selling.secondary ? { secondary: selling.secondary } : {}), ...(selling.link && sellsBy(selling, "website") ? { link: selling.link } : {}) } } : {};
type StockColumns = { source?: string | null; stock_mode?: string | null; stock_quantity?: number | null; agent_orders?: boolean | null; external_spec?: unknown;
  image_url?: string | null; photos?: unknown; other_prices?: unknown };
/** The product's prices in each other currency it has, in words: its own price or each variant's, then its extras'. */
function otherCurrencyDetails(row: { price_amount?: number | null; price_mode?: string | null; currency?: string | null; other_prices?: unknown; external_spec?: unknown },
  variants: ProductVariant[], fields: BusinessField[]): string {
  const pricing = { currency: row.currency ?? null, basePrice: orderablePrice({ price_amount: row.price_amount ?? null, currency: row.currency ?? null, price_mode: row.price_mode }), otherPrices: row.other_prices };
  const byKey = new Map(fields.map(f => [f.key, f.label]));
  const addons = row.external_spec && typeof row.external_spec === "object" && Array.isArray((row.external_spec as { addons?: unknown }).addons)
    ? (row.external_spec as { addons: { name?: unknown; price?: unknown; prices?: unknown }[] }).addons : [];
  return productCurrencies(pricing, variants).slice(1).map(code => {
    const items = variants.length
      ? variants.filter(v => v.is_active).flatMap(v => {
        const price = unitPriceIn(pricing, v, code);
        return price === null ? [] : [`${Object.entries(v.options).map(([key, value]) => `${byKey.get(key) ?? key} ${value}`).join(", ")}: ${price}`];
      })
      : [unitPriceIn(pricing, undefined, code)].flatMap(price => price === null ? [] : [String(price)]);
    const extras = addons.flatMap(a => {
      if (typeof a.name !== "string" || typeof a.price !== "number") return [];
      const price = addonPriceIn({ price: a.price, prices: a.prices }, pricing.currency, code);
      return price === null ? [] : [`${a.name}: +${price}`];
    });
    return items.length ? `${code}: ${[...items, ...extras].join("; ")}` : "";
  }).filter(Boolean).join(" | ");
}
/** A linked product's paid extras in words, with the variants each is offered for. */
function extraDetails(spec: unknown, variants: ProductVariant[], currency: string): string {
  const addons = spec && typeof spec === "object" && Array.isArray((spec as { addons?: unknown }).addons) ? (spec as { addons: { name?: unknown; price?: unknown; appliesToVariants?: unknown }[] }).addons : [];
  return addons.flatMap(a => {
    if (typeof a.name !== "string" || typeof a.price !== "number") return [];
    const only = Array.isArray(a.appliesToVariants) ? variants.filter(v => v.external_id && (a.appliesToVariants as unknown[]).includes(v.external_id)).map(v => Object.values(v.options).join(" ")) : [];
    return [`${a.name}: +${a.price} ${currency}${only.length ? ` (vetëm për ${only.join(", ")})` : ""}`];
  }).join("; ");
}
/**
 * What the order takes from the customer beyond the variant, the same for every product: a linked product's catalog
 * declares it (its other choices and the item's fields), a manual product has the owner's questions turned on for it.
 * What the business makes itself (an output) is not the customer's to give. Without this the agent asked for a choice
 * and could not say what there was to choose from (synthetic test, 2026-12-13).
 */
function personalizationOf(row: { source?: string | null; external_spec?: unknown; attributes?: unknown }, variants: ProductVariant[], fields: BusinessField[]): ProductPersonalization[] {
  const spec = row.source === "linked" && row.external_spec && typeof row.external_spec === "object" ? row.external_spec as Partial<LinkedSpec> : null;
  if (!spec) return productAskFields(fields, row.attributes).map(f => ({ label: f.unit ? `${f.label} (${f.unit})` : f.label, type: f.type, required: true,
    ...(f.type === "select" && f.options?.length ? { values: f.options } : {}) }));
  const variantKeys = new Set(variants.flatMap(v => Object.keys(v.options)));
  return [
    ...(Array.isArray(spec.options) ? spec.options : []).filter(o => !variantKeys.has(o.key) && o.values?.length)
      .map(o => ({ label: o.label, type: "select" as const, required: o.required !== false, values: o.values.map(v => v.name) })),
    ...(Array.isArray(spec.fields) ? spec.fields : []).filter(f => (f.appliesTo ?? "item") === "item" && f.role !== "output")
      .map(f => ({ label: f.label, type: f.type === "choice" ? "select" as const : f.type, required: f.required === true,
        ...(f.type === "choice" && f.values?.length ? { values: f.values.map(v => v.name) } : {}) })),
  ];
}
const withServiceSelling = (row: GroundedService, extras: Extras): GroundedService => row.booking_enabled ? row : { ...row, ...groundedSelling(extras.selling) };
/** Turns the stored kind fields, the business's own fields and the variants into words the agent can match a request against. */
function withItemDetails(row: GroundedProduct & StockColumns & { item_kind?: string; attributes?: unknown; availability?: string }, extras: Extras = noExtras): GroundedProduct {
  // The raw count never reaches the agent: only the fact the business lets customers know.
  const { item_kind, attributes, availability, source, stock_mode, stock_quantity, agent_orders, external_spec, image_url, photos: gallery, ...rest } = row;
  // The agent knows which photos exist by their titles; it never sees a link (the server sends them).
  const pictures = productPhotos({ photos: gallery, image_url });
  const photos = pictures.length ? pictures.map((photo, index) => `${index + 1}. ${index === 0 ? "Kopertina" : "Foto"}${photo.title ? `: ${photo.title}` : ""}`).join("; ") : "";
  const counted = { source, stock_mode, stock_quantity };
  const details = attributeDetails(item_kind ?? "product", attributes, attributeFields(extras.fields));
  const own = extras.variants.get(row.id) ?? [];
  const choiceFields = namedChoiceFields({ source, external_spec }, extras.fields);
  // Variant rows win over the lists kept on the product; a variant without its own price
  // takes the product's price only when that is one fixed number.
  const variants = own.length ? variantDetails(own, choiceFields, { price: orderablePrice({ price_amount: row.price_amount ?? null, currency: row.currency ?? null, price_mode: row.price_mode }), currency: row.currency ?? "ALL" },
    variant => stockFact(effectiveQuantity(counted, variant), extras.stock, row.price_unit)) : "";
  // The names the reply uses in a variant's price slot ([[price:id:name]]); the server writes the price.
  const pricesByVariant = own.length ? variantPrices(own, choiceFields, orderablePrice({ price_amount: row.price_amount ?? null, currency: row.currency ?? null, price_mode: row.price_mode })) : {};
  const choices = own.length ? "" : choiceDetails(choiceLists(attributes), extras.fields);
  const stock = productStockFact({ ...counted, price_unit: row.price_unit }, own, extras.stock);
  const paidExtras = source === "linked" ? extraDetails(external_spec, own, row.currency ?? "ALL") : "";
  const personalization = personalizationOf({ source, external_spec, attributes }, own, extras.fields);
  const selling = groundedSelling(effectiveSelling(extras.sellings.get(row.id) ?? null, extras.selling));
  const { other_prices, ...listed } = rest;
  // Variants with different prices: the product's one price ("from 2200 per piece") is only the cheapest, and the
  // agent quoted it for every variant (Zana Store, 2026-12-10: A3 at 2700 offered as "from 2200"). The product
  // then carries the variants' real range; each variant's own price stays in variants.
  const { price_max, ...price } = effectivePrice({ price_amount: listed.price_amount ?? null, currency: listed.currency ?? null, price_mode: listed.price_mode, price_max: listed.price_max }, own);
  const shown = own.length ? { ...listed, ...price, ...(price_max !== null || listed.price_max !== undefined ? { price_max } : {}) } : listed;
  const otherCurrencies = otherCurrencyDetails({ ...row, other_prices, external_spec }, own, choiceFields);
  return { ...shown, ...(otherCurrencies ? { otherCurrencies } : {}), ...(details ? { details } : {}), ...(variants ? { variants } : {}), ...(Object.keys(pricesByVariant).length ? { variantPrices: pricesByVariant } : {}), ...(choices ? { choices } : {}), ...(personalization.length ? { personalization } : {}), ...(paidExtras ? { extras: paidExtras } : {}), ...(availability === "reserved" || availability === "rented" ? { availability } : {}), ...(stock ? { stock } : {}),
    ...(selling.selling ? selling : (agent_orders === false ? { ordering: "information_only" as const } : {})), ...(photos ? { photos } : {}) };
}
/**
 * One product exactly as the agent reads it (the same projection as a live reply), for the owner's
 * preview: the most recently updated active product, or the given one. Null when there is none.
 */
export async function agentProductView(db: SupabaseClient, businessId: string, productId?: string) {
  const read = (columns: string) => {
    let query = db.from("products").select(columns).eq("business_id", businessId).eq("is_active", true).is("archived_at", null);
    query = productId ? query.eq("id", productId) : query.order("updated_at", { ascending: false });
    return query.limit(1).maybeSingle();
  };
  const [counted, extras] = await Promise.all([read(productColumns), readExtras(db, businessId)]);
  const row = (counted.error ? await read(baseProductColumns) : counted).data as unknown as (GroundedProduct & StockColumns) | null;
  if (!row) return null;
  const product = withItemDetails(row, extras);
  const price = customerPriceText({ ...product, price_amount: product.price_amount ?? null, currency: product.currency ?? null });
  return { product, line: `${product.name}${price ? ` — ${price}` : ""}` };
}
/** Active, unsold products. Before the stock migration the stock columns are absent: read without them. */
async function readProducts(db: SupabaseClient, businessId: string) {
  const read = (columns: string) => db.from("products").select(columns, { count: "exact" })
    .eq("business_id", businessId).eq("is_active", true).neq("availability", "sold").order("id").limit(1000);
  const counted = await read(productColumns);
  return (counted.error ? await read(baseProductColumns) : counted) as unknown as { data: GroundedProduct[] | null; error: unknown; count: number | null };
}
/** The business's own fields and the active variants of its products. */
async function readExtras(db: SupabaseClient, businessId: string): Promise<Extras> {
  try { return await readExtrasOrThrow(db, businessId); } catch { return noExtras; }
}
async function readExtrasOrThrow(db: SupabaseClient, businessId: string): Promise<Extras> {
  const variantRead = (columns: string) => db.from("product_variants").select(columns).eq("business_id", businessId).eq("is_active", true).order("position").limit(5000);
  const [business, settings, counted, way, ways] = await Promise.all([
    db.from("businesses").select("product_fields").eq("id", businessId).maybeSingle(),
    db.from("businesses").select("stock_settings").eq("id", businessId).maybeSingle(),
    variantRead("product_id,external_id,options,sku,price_amount,is_active,stock_quantity,other_prices"),
    db.from("businesses").select("selling").eq("id", businessId).maybeSingle(),
    db.from("products").select("id,selling").eq("business_id", businessId).eq("is_active", true).order("id").limit(1000),
  ]);
  // Before the stock migration the count column is absent: the variants are still read, without stock.
  const variants = counted.error ? await variantRead("product_id,options,sku,price_amount,is_active") : counted;
  const map = new Map<string, ProductVariant[]>();
  for (const v of (variants.error ? [] : variants.data ?? []) as unknown as (ProductVariant & { product_id: string })[])
    map.set(v.product_id, [...(map.get(v.product_id) ?? []), { external_id: v.external_id ?? null, options: v.options, sku: v.sku, price_amount: v.price_amount, is_active: v.is_active, stock_quantity: v.stock_quantity ?? null, other_prices: v.other_prices }]);
  return { fields: business.error ? [] : readBusinessFields(business.data?.product_fields), variants: map,
    stock: settings.error ? defaultStockSettings : readStockSettings(settings.data?.stock_settings),
    selling: way.error ? null : readSelling(way.data?.selling),
    sellings: new Map((ways.error ? [] : (ways.data ?? []) as { id: string; selling?: unknown }[]).flatMap(row => {
      const own = readProductSelling(row.selling);
      return own ? [[row.id, own] as const] : [];
    })) };
}
export type GroundedService = ReferenceProduct & { description?: string; duration_minutes?: number; booking_enabled?: boolean;
  /** A service the agent does not book follows how the business sells. */
  selling?: GroundedSelling };
export type GroundedKnowledge = { id: string; title: string; body: string; intent_key?: string | null; updated_at?: string;
  /** Where its current value is read; the reply gets only the verified value (liveFacts), never this address. */
  live_source?: import("@/lib/knowledge/live-source-model").LiveSource | null };
export type BusinessGrounding = {
  products: GroundedRead<GroundedProduct>;
  services: GroundedRead<GroundedService>;
  knowledge: GroundedRead<GroundedKnowledge>;
  documents: GroundedRead<{ id: string; title: string; url: string; excerpt: string }>;
  /** Service configuration is not slot availability, request readiness or permission to book. */
  bookingModuleEnabled: boolean;
  availability: "unverified";
  inventory: "unsupported";
};
export function readResult<T>(source: GroundedRead<T>["source"], businessId: string,
  result: { data: T[] | null; error?: unknown; count?: number | null }, enabled = true): GroundedRead<T> {
  const records = enabled && !result.error ? result.data ?? [] : [];
  const total = enabled && !result.error && typeof result.count === "number" ? result.count : null;
  const status: ReadStatus = !enabled ? "unavailable" : result.error ? "unavailable"
    : total === 0 ? "no_match" : total === records.length ? "complete" : "partial";
  return { source, businessId, status, total, records, retrievedAt: new Date().toISOString(),
    ...(!enabled ? { reason: "module_disabled" } : result.error ? { reason: "read_failed" }
      : status === "partial" ? { reason: total === null ? "completeness_unverified" : "row_limit" } : {}) };
}

/** Adapter over the information pipeline's existing reads. Caller supplies its
 * trusted tenant and current runtimeModules result; never expose as a client RPC.
 * Count and bounded rows come from the same PostgREST statement/snapshot. */
export async function readBusinessGrounding(db: SupabaseClient, businessId: string, modules: string[] | null,
  entity?: { kind: "product" | "service"; id: string } | { kind: "product" | "service"; id: string }[]): Promise<BusinessGrounding> {
  const enabled = (module: string) => !modules || modules.includes(module);
  const absent = { data: [], error: null, count: 0 };
  const [p, s, k, extras] = await Promise.all([
    enabled("products") ? readProducts(db, businessId) : absent,
    enabled("services") ? db.from("booking_services").select("id,name,description,price_amount,currency,price_mode,duration_minutes,booking_enabled", { count: "exact" })
      .eq("business_id", businessId).eq("is_active", true).order("id").limit(500) : absent,
    enabled("knowledge") ? db.from("knowledge_entries").select("id,title,body,intent_key,updated_at,live_source", { count: "exact" })
      .eq("business_id", businessId).eq("is_active", true).order("sort_order").limit(1000) : absent,
    enabled("products") || enabled("services") ? readExtras(db, businessId) : noExtras,
  ]);
  const products = readResult<GroundedProduct>("products", businessId, p, enabled("products"));
  products.records = products.records.map(row => withItemDetails(row, extras));
  const services = readResult<GroundedService>("booking_services", businessId, s, enabled("services"));
  services.records = services.records.map(row => withServiceSelling(row, extras));
  // A coordinator-resolved relative reference can lie outside the bounded read.
  // Fetch its current facts using the SAME active/tenant restrictions, not its
  // historical presented name/price. This never makes a partial read complete.
  const pins = entity ? Array.isArray(entity) ? entity : [entity] : [];
  for (const item of pins) {
    const result = item.kind === "product" ? products : services;
    if (result.status === "unavailable" || result.records.some(row => row.id === item.id)) continue;
    const pinned = (columns: string) => db.from(item.kind === "product" ? "products" : "booking_services").select(columns)
      .eq("business_id", businessId).eq("is_active", true).eq("id", item.id).maybeSingle();
    let extra = await pinned(item.kind === "product" ? productColumns : "id,name,description,price_amount,currency,price_mode,duration_minutes,booking_enabled");
    if (extra.error && item.kind === "product") extra = await pinned(baseProductColumns);
    if (extra.error) { result.status = "unavailable"; result.reason = "reference_read_failed"; result.records = []; result.total = null; break; }
    if (extra.data && "id" in extra.data && extra.data.id === item.id) { result.records.push((item.kind === "product" ? withItemDetails(extra.data as unknown as GroundedProduct, extras) : withServiceSelling(extra.data as unknown as GroundedService, extras)) as GroundedProduct & GroundedService); result.status = "partial"; result.reason = "selected_entity_outside_snapshot"; }
  }
  return { products, services,
    knowledge: readResult("knowledge_entries", businessId, k, enabled("knowledge")),
    documents: { source: "catalog_sections", businessId, status: "unverified", reason: "not_queried", retrievedAt: new Date().toISOString(), records: [], total: null },
    bookingModuleEnabled: enabled("bookings"), availability: "unverified", inventory: "unsupported" };
}

/** Bounded per-turn projection. No facts are written to conversation state. */
export async function projectBusinessGrounding(read: BusinessGrounding, message: string, entity?: { kind: "product" | "service"; id: string }) {
  const subset = async <T extends ReferenceProduct & { description?: string | null }>(result: GroundedRead<T>, kind: "product" | "service"): Promise<GroundedRead<T>> => {
    const named = await matchingCatalogNames(result.records, messageUnderstanding(message).positiveEntityText);
    const priority = result.records.filter(row => entity?.kind === kind && entity.id === row.id);
    const records = [...new Map([...priority, ...named, ...result.records].map(row => [row.id, row])).values()]
      .slice(0, 12).map(row => ({ ...row, description: row.description?.slice(0, 600),
        ...((row.description?.length ?? 0) > 600 ? { descriptionTruncated: true } : {}) }));
    return { ...result, records, ...(records.length < result.records.length ? { status: "partial" as const, reason: "context_limit" } : {}) };
  };
  // Service mirrors are not an independent authority and can be edited as knowledge.
  // Use booking_services for current price/duration/booking configuration instead.
  const [ranked, products, services] = await Promise.all([
    rankKnowledge(read.knowledge.records.filter(row => row.intent_key !== "service"), message),
    subset(read.products, "product"), subset(read.services, "service"),
  ]);
  const records = ranked.slice(0, 12).map(({ entry }) => ({ ...entry, body: entry.body.slice(0, 1500), ...(entry.body.length > 1500 ? { bodyTruncated: true } : {}) }));
  const knowledge = { ...read.knowledge, records };
  if (!["unavailable", "unverified"].includes(knowledge.status)) {
    knowledge.status = !records.length ? read.knowledge.status === "partial" ? "partial" : "no_match" : "partial";
    knowledge.reason = !records.length ? "no_relevant_evidence_in_read" : "relevance_subset_not_complete_policy";
  }
  return { ...read, products, services, knowledge };
}

type ExactReply = { reply: string; presentedProducts?: ReferenceProduct[]; presentedServices?: ReferenceProduct[] };
const priced = (p: ReferenceProduct) => typeof p.price_amount === "number" && Number.isFinite(p.price_amount) && p.price_amount >= 0 && Boolean(p.currency?.trim());
function price(p: ReferenceProduct) {
  if (p.price_mode === "request") return "çmimi sipas kërkesës; stafi e jep çmimin";
  return customerPriceText({ ...p, price_amount: p.price_amount ?? null, currency: p.currency ?? null }) ?? "çmimi nuk është i përcaktuar; kontakto biznesin";
}
/** Small, fixed factual operations, not a router or natural-language SQL engine.
 * Invoke only AFTER the coordinator selected an informational execution path. */
export async function exactBusinessAnswer(read: BusinessGrounding, message: string, entity?: { kind: "product" | "service"; id: string }): Promise<ExactReply | undefined> {
  const readKind = messageUnderstanding(message).businessRead;
  const count = readKind === "product_count", extreme = readKind === "cheapest" || readKind === "most_expensive";
  const priceQuery = readKind === "price", servicesQuery = readKind === "services";
  const duration = readKind === "duration", stock = readKind === "inventory";
  if (stock) return { reply: "Nuk kam burim të verifikuar për stokun. Prania në katalog nuk konfirmon disponueshmërinë; kontakto biznesin." };
  if (!count && !extreme && !priceQuery && !servicesQuery && !duration) return;
  const [serviceMatches, productMatches] = await Promise.all([
    matchingCatalogNames(read.services.records, count || extreme || servicesQuery ? "" : message), matchingCatalogNames(read.products.records, count || extreme || servicesQuery ? "" : message),
  ]);
  const kind = !count && !extreme && (servicesQuery || duration || entity?.kind === "service" || serviceMatches.length && !productMatches.length) ? "service" : "product";
  const result = kind === "product" ? read.products : read.services;
  if (result.status === "unavailable") return { reply: result.reason === "module_disabled"
    ? "Ky informacion është çaktivizuar për biznesin. Kontakto stafin."
    : "Nuk munda t’i verifikoj të dhënat tani. Kjo nuk do të thotë se katalogu është bosh; provo përsëri." };
  if (count) return { reply: read.products.total === null ? "Nuk munda të verifikoj numrin e plotë të produkteve."
    : `Në katalog janë ${read.products.total} produkte aktive. Ky numër nuk tregon stokun ose mundësinë e porositjes.` };
  if (extreme) {
    if (read.products.status === "no_match") return { reply: "Nuk gjeta produkte aktive në katalog." };
    if (read.products.status !== "complete") return { reply: "Kam vetëm një pjesë të katalogut; nuk mund të përcaktoj produktin më të lirë ose më të shtrenjtë në të gjithë katalogun." };
    const rows = read.products.records;
    if (!rows.length) return { reply: "Nuk gjeta produkte aktive në katalog." };
    if (rows.some(p => !priced(p)) || new Set(rows.map(p => p.currency)).size !== 1)
      return { reply: "Nuk mund t’i krahasoj të gjitha çmimet: disa mungojnë ose monedhat ndryshojnë. Për cilin produkt ose monedhë po pyet?" };
    const value = (readKind === "cheapest" ? Math.min : Math.max)(...rows.map(p => p.price_amount!));
    const matches = rows.filter(p => p.price_amount === value);
    return { reply: `${matches.length > 1 ? "Ka produkte me çmim të barabartë" : "Sipas çmimeve aktuale të katalogut"}:\n${matches.slice(0, 10).map(p => `${p.name} — ${price(p)}`).join("\n")}${matches.length > 10 ? "\nLista e barazimeve është e pjesshme." : ""}`,
      presentedProducts: matches.slice(0, 10) };
  }
  if (servicesQuery) {
    const rows = read.services.records.slice(0, 10);
    return rows.length ? { reply: `${read.services.status === "complete" && rows.length === read.services.records.length ? "Shërbimet aktive" : "Disa shërbime aktive (listë e pjesshme)"}:\n${rows.map(s => `${s.name} — ${price(s)}${s.duration_minutes ? `; ${s.duration_minutes} min` : ""}`).join("\n")}\nPrania e shërbimit nuk konfirmon termine të lira apo autorizim rezervimi.`, presentedServices: rows }
      : { reply: read.services.status === "no_match" ? "Nuk gjeta shërbime aktive." : "Nuk munda të verifikoj listën e shërbimeve." };
  }
  const matches = entity ? result.records.filter(p => p.id === entity.id) : kind === "product" ? productMatches : serviceMatches;
  if ((!entity && result.status !== "complete") || productMatches.length && serviceMatches.length && !entity || matches.length !== 1)
    return { reply: "Nuk e identifikova me siguri një produkt ose shërbim të vetëm. Cilin emër të plotë ke parasysh?" };
  const selected = matches[0] as GroundedService;
  return { reply: duration ? `${selected.name}: ${selected.duration_minutes ? `${selected.duration_minutes} min. Kjo nuk konfirmon termine të lira.` : "kohëzgjatja nuk është verifikuar."}`
    : (selected as GroundedProduct).variants ? `${selected.name}: ${(selected as GroundedProduct).variants}.`
    : `${selected.name}: ${price(selected)}.${(selected as GroundedProduct).choices ? ` ${(selected as GroundedProduct).choices}.` : ""}`, ...(kind === "product" ? { presentedProducts: [selected] } : { presentedServices: [selected] }) };
}
