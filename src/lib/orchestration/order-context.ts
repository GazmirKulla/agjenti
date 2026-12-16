import { createServiceSupabase } from "@/lib/supabase/service";
import { requireRuntimeModules } from "@/lib/capabilities/enforcement";
import type { ProcessVersion } from "./linear-definition";
import { TransitionError, type Field, type Instance, type Observation, type ProcessDefinition, type Snapshot, type Value } from "./contracts";
import { definitionFor, offeredPhotos, type Environment } from "./transition";
import { articleQuantityBounds, orderFields, orderQuantityBounds } from "./order-definition";
import { digest, validFieldValue, validateDefinition, validKey } from "./definition";
import { productAskFields, readBusinessFields, type BusinessField } from "@/lib/items/fields";
import { choiceLists, matchVariant, variantChoices, variantFieldId, type ChoiceLists, type ProductVariant } from "@/lib/products/variants";
import { orderablePrice } from "@/lib/products/pricing";
import { effectiveQuantity, hasStockFor, stockSufficiency } from "@/lib/products/stock";
import type { LinkedSpec } from "@/lib/integrations/linked-catalog";
import { addonPriceIn, productCurrencies, unitPriceIn } from "@/lib/currency/other-prices";
export type OrderTerms = { productId: string; productName: string; unitAmount: number; currency: string; quantity: number };
/** How much the customer orders. Priced per unit (m³, box…): a number in that unit, asked after the product. Sold as an
 * article (no unit): how many of it, taken when the customer says it and never asked; one without it. */
export const orderQuantityField = "order_quantity";
const quantityField: Field = { id: orderQuantityField, subject: "order_line", label: "Quantity", type: "number", required: true, ...orderQuantityBounds };
const articleQuantityField: Field = { ...quantityField, required: false, ...articleQuantityBounds,
  label: "How many of this same article the customer orders, only when they say how many (one otherwise); never a number that describes the article itself, such as its pieces, size or model" };
export const validOrderQuantity = (value: unknown, unit: string | null): value is number =>
  typeof value === "number" && validFieldValue(unit ? quantityField : articleQuantityField, value);
/**
 * The currency the customer pays in, for a product with prices in more than one (2200 ALL, 25 EUR): optional, read
 * from what the customer says; without it the order is in the product's own currency. Only the currencies the item
 * has a price in are offered; the server prices the line in it and the database checks it again.
 */
export const orderCurrencyField = "order_currency";
const priceUnitOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
/** The product's active variants (sizes, lengths…); empty when it has none. */
export async function readProductVariants(businessId: string, productId: string): Promise<ProductVariant[]> {
  const { data, error } = await createServiceSupabase().from("product_variants").select("id,external_id,options,sku,price_amount,is_active,other_prices")
    .eq("business_id", businessId).eq("product_id", productId).eq("is_active", true).order("position");
  if (error) throw new TransitionError("product_unavailable");
  return (data ?? []) as ProductVariant[];
}
/** The price a variant sets: its own, else the product's orderable price, else (nothing chosen yet) the lowest variant price.
 * productPrice is null when the product's own price is not one fixed number (from, range, on request). */
export function variantUnitAmount(variants: ProductVariant[], productPrice: number | null, chosen?: Record<string, unknown>) {
  if (!variants.length) return productPrice;
  const variant = chosen ? matchVariant(variants, chosen) : undefined;
  if (variant) return variant.price_amount ?? productPrice;
  const prices = variants.flatMap(v => typeof v.price_amount === "number" ? [v.price_amount] : []);
  return productPrice ?? (prices.length ? Math.min(...prices) : null);
}
/** The product's prices: its own currency and fixed price, and its own prices in other currencies. */
export type ProductPricing = { currency: string | null; basePrice: number | null; otherPrices?: unknown };
/** The currencies the item can be ordered in with the variant chosen so far (all of them before it is chosen). */
export function offeredCurrencies(pricing: ProductPricing, variants: ProductVariant[], chosen?: Record<string, unknown>) {
  const variant = chosen ? matchVariant(variants, chosen) : undefined;
  const all = productCurrencies(pricing, variants);
  return variant || !variants.length ? all.filter(c => unitPriceIn(pricing, variant, c) !== null) : all;
}
/**
 * The line's currency and unit price with the chosen extras: the customer's currency when the item has a price in
 * it (its variant's and each chosen extra's), else the product's own. The database applies the same rule.
 */
export function pricedLine(pricing: ProductPricing, variants: ProductVariant[], spec: LinkedSpec | null, chosen: Record<string, unknown> = {}) {
  const own = { currency: pricing.currency, unit: priceWithExtras(variantUnitAmount(variants, pricing.basePrice, chosen), spec, chosen) };
  const wanted = chosen[orderCurrencyField];
  if (typeof wanted !== "string" || wanted === pricing.currency || !pricing.currency) return own;
  const variant = variants.length ? matchVariant(variants, chosen) : undefined;
  if (variants.length && !variant) return own;
  const unit = unitPriceIn(pricing, variant, wanted);
  const extras = priceWithExtras(unit, spec, chosen, { productCurrency: pricing.currency, currency: wanted });
  return extras === null ? own : { currency: wanted, unit: extras };
}
type OrderProduct = { terms: OrderTerms; basePrice: number | null; lists: ChoiceLists; priceUnit: string | null; pricing: ProductPricing; variants: ProductVariant[];
  /** The product's stored attributes: which of the business's customer questions it uses. */
  attributes: unknown;
  /** A product linked to the business website: what its catalog declares the order needs. */
  spec: LinkedSpec | null };
/** requested: the reviewed quantity, in the product's unit or as whole articles; one when none was reviewed. */
async function readOrderProduct(businessId: string, productId: string, collectionOnly: boolean, chosen?: Record<string, unknown>, requested?: unknown): Promise<OrderProduct> {
  await requireRuntimeModules(businessId, collectionOnly ? ["products"] : ["products", "orders"]);
  const [{ data, error }, variants] = await Promise.all([
    createServiceSupabase().from("products").select("id,name,price_amount,price_mode,price_unit,currency,other_prices,attributes,source,external_spec,agent_orders")
      .eq("business_id", businessId).eq("id", productId).eq("is_active", true).maybeSingle(),
    readProductVariants(businessId, productId),
  ]);
  // Only a fixed product price is orderable; "from", ranges and on-request prices need a priced variant.
  const basePrice = data ? orderablePrice(data) : null;
  const spec = data?.source === "linked" ? readSpec(data.external_spec) : null;
  const pricing: ProductPricing = { currency: data?.currency ?? null, basePrice, otherPrices: data?.other_prices };
  const line = data ? pricedLine(pricing, variants, spec, chosen) : null;
  const unitAmount = line?.unit ?? null;
  if (error || !data || !collectionOnly && (typeof unitAmount !== "number" || unitAmount < 0 || !/^[A-Z]{3}$/.test(line?.currency ?? ""))) throw new TransitionError("product_unavailable");
  // The owner keeps this product for information only: the agent never takes an order for it.
  if (!collectionOnly && data.agent_orders === false) throw new TransitionError("product_information_only");
  const priceUnit = priceUnitOf(data.price_unit);
  if (requested !== undefined && !validOrderQuantity(requested, priceUnit)) throw new TransitionError("invalid_quantity");
  const quantity = validOrderQuantity(requested, priceUnit) ? requested : 1;
  return { basePrice, lists: choiceLists(data.attributes), attributes: data.attributes, priceUnit, spec, pricing, variants,
    terms: { productId: data.id, productName: data.name, unitAmount: unitAmount ?? 0, currency: line?.currency ?? "unpriced", quantity } };
}
/**
 * Whether the business's counted stock covers this order: the chosen variant's count, else the product's.
 * Without a chosen variant the order needs at least one choice with enough. "unverified" when the read
 * fails; uncounted stock (or a database before the stock migration) never blocks an order.
 */
/**
 * The counted stock for an order: ok when it covers the quantity (or is not counted), out when nothing is left, short
 * when some is left but less than the customer wants (the staff answers that, never the agent).
 */
export async function readOrderStock(businessId: string, productId: string, chosen: Record<string, unknown>, quantity: unknown): Promise<"ok" | "out" | "short" | "unverified"> {
  const db = createServiceSupabase();
  const [product, variants] = await Promise.all([
    db.from("products").select("stock_mode,stock_quantity,source").eq("business_id", businessId).eq("id", productId).maybeSingle(),
    db.from("product_variants").select("options,is_active,stock_quantity").eq("business_id", businessId).eq("product_id", productId).eq("is_active", true),
  ]);
  if (product.error?.code === "42703" || variants.error?.code === "42703") return "ok";
  if (product.error || variants.error || !product.data) return "unverified";
  const wanted = typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
  const own = (variants.data ?? []).map(v => ({ ...v, sku: null, price_amount: null })) as ProductVariant[];
  const variant = own.length ? matchVariant(own, chosen) : undefined;
  const counted = product.data;
  const candidates = variant || !own.length ? [variant] : own;
  if (candidates.some(v => hasStockFor(counted, v, wanted))) return "ok";
  return candidates.some(v => (effectiveQuantity(counted, v) ?? 0) > 0) ? "short" : "out";
}
/**
 * A customer's question whether the stock covers a quantity (asks.ts), answered from the count without revealing it.
 * A quantity the count does not cover is the staff's to answer (staff_check): the reply never learns that there are
 * not that many, so it can neither say nor hint it.
 */
export async function readStockCheck(businessId: string, productId: string, quantity: number): Promise<"enough" | "staff_check" | "not_counted" | "unverified"> {
  const db = createServiceSupabase();
  const [product, variants] = await Promise.all([
    db.from("products").select("stock_mode,stock_quantity,source").eq("business_id", businessId).eq("id", productId).maybeSingle(),
    db.from("product_variants").select("stock_quantity").eq("business_id", businessId).eq("product_id", productId).eq("is_active", true),
  ]);
  if (product.error || variants.error || !product.data) return "unverified";
  const sufficiency = stockSufficiency(product.data, variants.data ?? [], quantity);
  return sufficiency === "not_enough" ? "staff_check" : sufficiency;
}
export async function readOrderTerms(businessId: string, productId: string, collectionOnly = false, chosen?: Record<string, unknown>, quantity?: unknown) {
  return (await readOrderProduct(businessId, productId, collectionOnly, chosen, quantity)).terms;
}
/** The catalog declaration when it has the expected shape; anything else asks nothing more. */
function readSpec(raw: unknown): LinkedSpec | null {
  const spec = raw && typeof raw === "object" ? (raw as Partial<LinkedSpec>) : null;
  return spec && Array.isArray(spec.options) && Array.isArray(spec.fields) ? { version: spec.version === 1 ? 1 : 2, options: spec.options, addons: Array.isArray(spec.addons) ? spec.addons : [], fields: spec.fields } : null;
}
const SPEC_FIELD_TYPES: Record<string, Field["type"]> = { text: "text", number: "number", boolean: "boolean", date: "date", choice: "choice", photo: "photo", file: "photo" };
/** A paid extra of a linked product, answered yes when the customer chooses it (addon_<website id>). */
export const addonFieldId = (id: string) => `addon_${id}`;
/** The extras the agent can offer: a valid key, a price, and (once the variant is chosen) offered for that variant. */
export function offeredAddons(spec: LinkedSpec, variant?: ProductVariant) {
  return spec.addons.filter(a => validKey(addonFieldId(a.id)) && typeof a.price === "number" && a.price >= 0
    && (!variant || !a.appliesToVariants?.length || a.appliesToVariants.includes(variant.external_id ?? "")));
}
/**
 * The unit price with the extras the customer chose; the database adds the same (order_addon_amount). In another
 * currency each chosen extra needs its own price in it: null when one has none.
 */
export function priceWithExtras(unit: number | null, spec: LinkedSpec | null, chosen?: Record<string, unknown>, other?: { productCurrency: string | null; currency: string }) {
  if (unit === null || !spec || !chosen) return unit;
  let extra = 0;
  for (const a of spec.addons) {
    if (chosen[addonFieldId(a.id)] !== true || typeof a.price !== "number") continue;
    const price = other ? addonPriceIn(a, other.productCurrency, other.currency) : a.price;
    if (price === null) return null;
    extra += price;
  }
  return Math.round((unit + extra) * 100) / 100;
}
/** The facts a linked product's catalog asks for, by key: its variant choices (variant_<key>), the rest under the catalog's own key, and its extras. */
export function specFieldIds(spec: LinkedSpec, variants: ProductVariant[]): string[] {
  const variantKeys = new Set(variants.filter(v => v.is_active).flatMap(v => Object.keys(v.options)));
  return [...spec.options.map(o => variantKeys.has(o.key) ? variantFieldId(o.key) : o.key),
    ...spec.fields.filter(f => (f.appliesTo ?? "item") === "item" && f.role !== "output" && SPEC_FIELD_TYPES[f.type]).map(f => f.key),
    ...offeredAddons(spec).map(a => addonFieldId(a.id))];
}
/**
 * For a product linked to the business website: asks, right after the product, what its catalog
 * declares: the variant (format, size…) from the active variants, the other choices (theme, color…)
 * and the item details (character, date, photo…), under the catalog's own keys; only the required
 * ones are asked, the optional ones are accepted when the customer gives them. The questions follow
 * the catalog as "Rifresko nga webi" last stored it; nothing is saved in a workflow. A question the
 * workflow already asks under the same key is not asked twice. The server maps the answers to the
 * website's ids when the order is sent (process_order_selection).
 */
export function composeSpecChoices(definition: ProcessDefinition, spec: LinkedSpec, variants: ProductVariant[], chosenVariant?: ProductVariant): ProcessDefinition {
  const active = variants.filter(v => v.is_active);
  const variantKeys = new Set(active.flatMap(v => Object.keys(v.options)));
  const added: Field[] = [];
  for (const option of spec.options) {
    const variant = variantKeys.has(option.key);
    const offered = variant ? [...new Set(active.flatMap(v => v.options[option.key] ? [v.options[option.key]] : []))] : option.values.map(v => v.name);
    if (!offered.length) continue;
    added.push({ id: variant ? variantFieldId(option.key) : option.key, subject: variant ? "product_variant" : "product_option", label: option.label,
      type: "choice", required: variant || option.required !== false, options: offered.slice(0, 100) });
  }
  for (const field of spec.fields) {
    const type = SPEC_FIELD_TYPES[field.type];
    // The business's output (a processed design) is never the customer's to give.
    if (!type || (field.appliesTo ?? "item") !== "item" || field.role === "output") continue;
    const values = field.type === "choice" ? (field.values ?? []).map(v => v.name) : [];
    if (field.type === "choice" && !values.length) continue;
    added.push({ id: field.key, subject: "order_line", label: field.label, type, required: field.required === true,
      ...(values.length ? { options: values.slice(0, 100) } : {}),
      ...(type === "number" && typeof field.min === "number" ? { min: field.min } : {}), ...(type === "number" && typeof field.max === "number" ? { max: field.max } : {}) });
  }
  // A paid extra is never asked as a step: it is part of the order only when the customer chooses it.
  const extras: Field[] = offeredAddons(spec, chosenVariant).map(a => ({ id: addonFieldId(a.id), subject: "order_line",
    label: `Extra: ${a.name} (+${a.price})`, type: "boolean", required: false }));
  added.push(...extras);
  const fresh = added.filter(f => !definition.fields.some(existing => existing.id === f.id));
  if (!fresh.length) return definition;
  const composed = structuredClone(definition);
  composed.fields.push(...fresh);
  const prompt = (f: Field) => f.type === "choice" ? `Which ${f.label}? Options: ${f.options!.join(", ")}`
    : f.type === "photo" ? `Ask the customer to send the photo for: ${f.label}.` : `${f.label}?`;
  // Only what the website requires gets its own question; an optional choice (a color with a store
  // default) is taken when the customer mentions it.
  const asked = fresh.filter(f => f.required);
  if (asked.length) insertAfterProduct(definition, composed, (selectorId, destination) => {
    const ids = asked.map(f => `spec_${digest([selectorId, f.id]).slice(0, 16)}`);
    composed.steps.push(...asked.map((f, i) => ({ id: ids[i], kind: "collect" as const, fieldId: f.id, prompt: prompt(f), next: ids[i + 1] ?? destination })));
    return ids[0];
  });
  addToReview(definition, composed, asked.map(f => f.id));
  // Chosen extras are shown in the review with their price; not choosing one is not missing anything.
  const shownExtras = fresh.filter(f => extras.includes(f)).map(f => f.id);
  for (const step of composed.steps) if (step.kind === "confirm" && step.fieldIds.includes(orderFields(definition.id).key("productId")))
    step.fieldIds = [...new Set([...step.fieldIds, ...shownExtras])];
  if (composed.fields.length > 64 || composed.steps.length > 128) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/** Inserts steps right after the product is chosen (after its server terms when they are resolved there). */
function insertAfterProduct(definition: ProcessDefinition, composed: ProcessDefinition, insert: (selectorId: string, destination: string) => string) {
  const productField = orderFields(definition.id).key("productId");
  for (const selector of definition.steps) {
    if (selector.kind !== "collect" || selector.fieldId !== productField) continue;
    const own = composed.steps.find(s => s.id === selector.id)!;
    if (own.kind !== "collect") continue;
    const next = composed.steps.find(s => s.id === own.next);
    const anchor = next?.kind === "resolve" ? next : own;
    if (anchor.kind !== "collect" && anchor.kind !== "resolve") continue;
    anchor.next = insert(selector.id, anchor.next);
  }
}
/** Adds fields to the order review that includes the product. */
function addToReview(definition: ProcessDefinition, composed: ProcessDefinition, ids: string[]) {
  const productField = orderFields(definition.id).key("productId");
  for (const step of composed.steps) if (step.kind === "confirm" && step.fieldIds.includes(productField)) {
    step.fieldIds = [...new Set([...step.fieldIds, ...ids])];
    step.requiredFieldIds = [...new Set([...(step.requiredFieldIds ?? step.fieldIds), ...ids])];
  }
}
/** For a product priced per unit, asks how much of that unit the customer wants (0.5 m³), right after
 * the product and before the review. The model reads the answer as a number; the server checks its bounds. */
export function composeOrderQuantity(definition: ProcessDefinition, unit: string): ProcessDefinition {
  if (definition.fields.some(f => f.id === orderQuantityField)) return definition;
  const composed = structuredClone(definition);
  const label = `Quantity in ${unit}`;
  composed.fields.push({ ...quantityField, label });
  insertAfterProduct(definition, composed, (selectorId, destination) => {
    const id = `quantity_${digest([selectorId, orderQuantityField]).slice(0, 16)}`;
    composed.steps.push({ id, kind: "collect", fieldId: orderQuantityField, prompt: `How much of this product, in ${unit}? Parts of a ${unit} are allowed only when it is a measure that can be divided (a length, weight, area or volume); a unit counted in whole pieces takes a whole number. Ask it as how many of the product by its name (how many puzzles, how many shirts), never with the unit word alone: the customer must not mistake it for one of the product's own choices (a number of pieces in it, a size).`, next: destination });
    return id;
  });
  addToReview(definition, composed, [orderQuantityField]);
  if (composed.fields.length > 64 || composed.steps.length > 128) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/** Adds one required choice step per variant field right after the product is chosen,
 * so the agent asks e.g. "Çfarë gjatësie?" before the order review. The values come from
 * the variant rows or, when there are none, from the lists kept on the product. */
export function composeVariantChoices(definition: ProcessDefinition, variants: ProductVariant[], fields: BusinessField[], lists: ChoiceLists = {}): ProcessDefinition {
  const choices = variantChoices(variants, fields, lists);
  if (!choices.length) return definition;
  const composed = structuredClone(definition);
  const added = choices.map(({ field, values }) => ({ id: variantFieldId(field.key), subject: "product_variant", label: field.unit ? `${field.label} (${field.unit})` : field.label,
    type: "choice" as const, required: true, options: values.slice(0, 100) }));
  for (const field of added) if (!composed.fields.some(f => f.id === field.id)) composed.fields.push(field);
  insertAfterProduct(definition, composed, (selectorId, destination) => {
    const ids = added.map(f => `variant_${digest([selectorId, f.id]).slice(0, 16)}`);
    composed.steps.push(...added.map((f, i) => ({ id: ids[i], kind: "collect" as const, fieldId: f.id, prompt: `Which ${f.label}? Options: ${f.options.join(", ")}`, next: ids[i + 1] ?? destination })));
    return ids[0];
  });
  addToReview(definition, composed, added.map(f => f.id));
  if (composed.fields.length > 64 || composed.steps.length > 128) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/** Customer questions are kept under their own prefix, so they never collide with a variant or a catalog key. */
export const customerQuestionPrefix = "ask_";
const questionTypes: Record<BusinessField["type"], Field["type"]> = { text: "text", number: "number", boolean: "boolean", select: "choice", photo: "photo" };
/**
 * Adds one required question per customer question the product uses (Struktura: "Klienti përgjigjet kur
 * porosit", turned on at the product), right after the product is chosen, e.g. "Teksti në
 * bluzë?". The answer goes with the order and is part of the review the customer approves.
 */
export function composeCustomerQuestions(definition: ProcessDefinition, questions: BusinessField[]): ProcessDefinition {
  const added: Field[] = questions.flatMap(q => q.type === "select" && !q.options?.length ? [] : [{
    id: `${customerQuestionPrefix}${q.key}`, subject: "order_line", label: q.unit ? `${q.label} (${q.unit})` : q.label,
    type: questionTypes[q.type], required: true, ...(q.type === "select" ? { options: q.options!.slice(0, 100) } : {}) }]);
  const fresh = added.filter(f => !definition.fields.some(existing => existing.id === f.id));
  if (!fresh.length) return definition;
  const composed = structuredClone(definition);
  composed.fields.push(...fresh);
  insertAfterProduct(definition, composed, (selectorId, destination) => {
    const ids = fresh.map(f => `question_${digest([selectorId, f.id]).slice(0, 16)}`);
    composed.steps.push(...fresh.map((f, i) => ({ id: ids[i], kind: "collect" as const, fieldId: f.id,
      prompt: f.type === "choice" ? `Which ${f.label}? Options: ${f.options!.join(", ")}` : f.type === "photo" ? `Ask the customer to send the photo for: ${f.label}.` : `${f.label}?`,
      next: ids[i + 1] ?? destination })));
    return ids[0];
  });
  addToReview(definition, composed, fresh.map(f => f.id));
  if (composed.fields.length > 64 || composed.steps.length > 128) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/**
 * The orders whose product was named for the first time by this event and whose product questions (variant,
 * choices, text…) are still unanswered: the first reading of the message could not see those questions.
 */
export function productQuestionsOpened(state: Snapshot, eventId: string, env: Environment): string[] {
  // A photo question counts only when the customer already sent a photo it could be about.
  const photoSent = offeredPhotos(state, env).length > 0;
  return Object.values(state.instances).filter(instance => {
    // An item with nothing to ask is ready at once (waiting_event): how many the customer said is still to be read.
    const ready = instance.status === "waiting_event";
    if (!ready && instance.status !== "waiting_input" && instance.status !== "running") return false;
    if (instance.facts[orderFields(instance.definitionId).key("productId")]?.eventId !== eventId) return false;
    const base = env.definitions.find(d => d.id === instance.definitionId && d.versionId === instance.versionId);
    let composed: ProcessDefinition;
    try { composed = definitionFor(state, instance, env); } catch { return false; }
    return composed.fields.some(f => !base?.fields.some(b => b.id === f.id) && f.source !== "server" && (f.type !== "photo" || photoSent) && !Object.hasOwn(instance.facts, f.id) && (!ready || f.id === orderQuantityField));
  }).map(instance => instance.id);
}
/** For a product sold as an article: how many the customer wants, as an optional value the reading takes only from what
 * they say (never asked as its own step; without it the order is for one). */
export function composeArticleQuantity(definition: ProcessDefinition): ProcessDefinition {
  if (definition.fields.some(f => f.id === orderQuantityField)) return definition;
  const composed = structuredClone(definition);
  composed.fields.push({ ...articleQuantityField });
  if (composed.fields.length > 64) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/**
 * For a product priced in more than one currency: the currency the customer pays in, as an optional choice the model
 * fills only from what the customer says (never asked as its own step; without it the product's own currency stays).
 */
export function composeOrderCurrency(definition: ProcessDefinition, offered: string[], own: string | null): ProcessDefinition {
  if (offered.length < 2 || definition.fields.some(f => f.id === orderCurrencyField)) return definition;
  const composed = structuredClone(definition);
  composed.fields.push({ id: orderCurrencyField, subject: "order_line", type: "choice", required: false, options: offered.slice(0, 6),
    label: `Currency the customer pays in, when the customer says it or it follows from where they are (otherwise ${own ?? offered[0]})` });
  if (composed.fields.length > 64) throw new TransitionError("product_composition_limit");
  return validateDefinition(composed);
}
/** What the order of one product needs, from the product's own data. */
export type OrderProductData = { variants: ProductVariant[]; lists: ChoiceLists; attributes: unknown; priceUnit: string | null;
  /** Its prices: the currencies it can be ordered in. */
  pricing?: ProductPricing;
  /** A product linked to the business website: what its catalog declares. */
  spec: LinkedSpec | null;
  /** The business's product fields (variant fields and customer questions). */
  fields: BusinessField[] };
/**
 * The order definition with what this product needs, right after the product: the one rule the agent follows
 * and the owner's preview shows. `chosen`: the customer's variant answers so far (extras follow the variant).
 */
export function composeOrderForProduct(definition: ProcessDefinition, data: OrderProductData, chosen: Record<string, unknown> = {}): ProcessDefinition {
  const quantity = data.priceUnit ? composeOrderQuantity(definition, data.priceUnit) : composeArticleQuantity(definition);
  const measured = data.pricing ? composeOrderCurrency(quantity, offeredCurrencies(data.pricing, data.variants, chosen), data.pricing.currency) : quantity;
  // A linked product: its catalog declares the variant and everything else, under the website's keys.
  if (data.spec) return composeSpecChoices(measured, data.spec, data.variants, matchVariant(data.variants, chosen));
  const withChoices = data.variants.length || Object.keys(data.lists).length ? composeVariantChoices(measured, data.variants, data.fields, data.lists) : measured;
  return composeCustomerQuestions(withChoices, productAskFields(data.fields, data.attributes));
}
export function orderContext(versions: ProcessVersion[]) {
  const terms = new Map<string, OrderTerms>();
  // Products the owner keeps for information only, so a started order says why it cannot go on.
  const informationOnly = new Set<string>();
  const variants = new Map<string, ProductVariant[]>();
  const bases = new Map<string, number | null>();
  const lists = new Map<string, ChoiceLists>();
  const attributes = new Map<string, unknown>();
  const units = new Map<string, string | null>();
  const specs = new Map<string, LinkedSpec | null>();
  const pricings = new Map<string, ProductPricing>();
  let fields: BusinessField[] = [];
  const chosenOf = (instance: Instance) => Object.fromEntries(Object.entries(instance.facts).filter(([id]) => id.startsWith("variant_")).map(([id, fact]) => [id, fact.value]));
  return {
    /** The definition with the chosen product's variant questions and its quantity. */
    withVariants(definition: ProcessDefinition, instance: Instance): ProcessDefinition {
      const productId = instance.facts[orderFields(definition.id).key("productId")]?.value;
      if (typeof productId !== "string") return definition;
      return composeOrderForProduct(definition, { variants: variants.get(productId) ?? [], lists: lists.get(productId) ?? {},
        attributes: attributes.get(productId), priceUnit: units.get(productId) ?? null, spec: specs.get(productId) ?? null, fields,
        ...(pricings.has(productId) ? { pricing: pricings.get(productId) } : {}) }, chosenOf(instance));
    },
    /** A different product never keeps the previous product's variant answers or quantity. */
    clearVariants(instance: Instance, previousProductId: string | undefined, eventId: string) {
      if (previousProductId === undefined || instance.productWorkflow?.productId === previousProductId) return;
      // The previous linked product's catalog answers (theme, character…) belong to it too.
      const previousSpec = specs.get(previousProductId);
      const specIds = new Set(previousSpec ? specFieldIds(previousSpec, variants.get(previousProductId) ?? []) : []);
      for (const [id, fact] of Object.entries(instance.facts))
        if ((id.startsWith("variant_") || id.startsWith(customerQuestionPrefix) || id === orderQuantityField || specIds.has(id)) && fact.eventId !== eventId) delete instance.facts[id];
    },
    async prepare(state: Snapshot, definitions: ProcessDefinition[], observation?: Observation) {
      const ids = new Map<string, { id: string; collectionOnly: boolean }>();
      for (const definition of definitions) {
        const fieldId = orderFields(definition.id).key("productId");
        if (!definition.fields.some(f => f.id === fieldId)) continue;
        const collectionOnly = !!definition.collection;
        const add = (value: Value | undefined) => {
          if (typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) ids.set(`${collectionOnly}:${value}`, { id: value, collectionOnly });
        };
        for (const instance of Object.values(state.instances)) if (instance.definitionId === definition.id && instance.versionId === definition.versionId) add(instance.facts[fieldId]?.value);
        for (const command of observation?.commands ?? []) {
          const facts = command.kind === "facts" ? command.values : command.kind === "start" || command.kind === "accept_offer" ? command.initialFacts : [];
          facts.filter(f => f.fieldId === fieldId).forEach(f => add(f.value));
        }
      }
      const productIds = [...new Set([...ids.values()].map(v => v.id))];
      const [business] = await Promise.all([
        productIds.length ? createServiceSupabase().from("businesses").select("product_fields").eq("id", state.businessId).maybeSingle() : Promise.resolve({ data: null, error: null }),
        ...productIds.map(async id => { try { variants.set(id, await readProductVariants(state.businessId, id)); } catch { variants.delete(id); } }),
        ...[...ids].map(async ([cacheKey, { id, collectionOnly }]) => {
          try {
            const read = await readOrderProduct(state.businessId, id, collectionOnly);
            terms.set(cacheKey, read.terms); bases.set(id, read.basePrice); pricings.set(id, read.pricing); lists.set(id, read.lists); attributes.set(id, read.attributes); units.set(id, read.priceUnit); specs.set(id, read.spec);
          } catch (error) {
            terms.delete(cacheKey);
            if (error instanceof TransitionError && error.code === "product_information_only") informationOnly.add(cacheKey);
          }
        }),
      ]);
      fields = business && "data" in business && !business.error ? readBusinessFields((business.data as { product_fields?: unknown } | null)?.product_fields) : [];
    },
    serverFacts(definition: ProcessDefinition, instance: Instance): Record<string, Value> {
      const { key } = orderFields(definition.id), productId = instance.facts[key("productId")]?.value;
      if (typeof productId !== "string") return {};
      const version = versions.find(v => v.id === definition.versionId);
      const flow = version?.graph.version === 2 ? version.graph.flows.find(f => f.id === definition.id) : undefined;
      if (flow?.productIds?.length && !flow.productIds.includes(productId)) throw new TransitionError("product_outside_workflow");
      const current = terms.get(`${!!definition.collection}:${productId}`);
      if (informationOnly.has(`${!!definition.collection}:${productId}`)) throw new TransitionError("product_information_only");
      if (!current) return {};
      const options = Object.fromEntries(definition.steps.flatMap(s => s.kind === "collect" && s.fieldId !== key("productId") && s.fieldId !== orderQuantityField && !["customer_name", "customer_phone", "customer_city", "customer_address", "customer_email"].includes(s.fieldId)
        && instance.facts[s.fieldId] ? [[s.fieldId, instance.facts[s.fieldId].value]] : []));
      const own = variants.get(productId) ?? [];
      // A linked product's optional catalog answers have no question of their own; they go with the order too.
      const spec = specs.get(productId);
      if (spec) for (const id of specFieldIds(spec, own)) if (instance.facts[id] && !Object.hasOwn(options, id)) options[id] = instance.facts[id].value;
      const facts = Object.fromEntries(Object.entries(instance.facts).map(([id, fact]) => [id, fact.value]));
      // The customer's currency goes with the order, so the server prices the line in it again (readOrderTerms).
      if (typeof facts[orderCurrencyField] === "string") options[orderCurrencyField] = facts[orderCurrencyField];
      const pricing = pricings.get(productId);
      // The chosen paid extras are part of the unit price, as the database computes it, in the line's currency.
      const line = pricing ? pricedLine({ ...pricing, basePrice: bases.has(productId) ? bases.get(productId)! : pricing.basePrice }, own, spec ?? null, facts) : null;
      const priced: Partial<OrderTerms> = { ...current, unitAmount: line?.unit ?? current.unitAmount, currency: line?.currency ?? current.currency };
      // Priced per unit: the quantity is the customer's answer; until it is given, there is none to review. An article
      // is one unless the customer said how many.
      const unit = units.get(productId) ?? null, ordered = instance.facts[orderQuantityField]?.value;
      if (unit) {
        // An item that was already ready before the product got a unit keeps the quantity it was taken with, instead
        // of leaving the order without one (every later detail of the order was refused: barriera, 2026-12-10).
        const kept = instance.facts[key("quantity")]?.value;
        if (validOrderQuantity(ordered, unit)) priced.quantity = ordered;
        else if (instance.status === "waiting_event" && validOrderQuantity(kept, unit)) priced.quantity = kept;
        else delete priced.quantity;
      } else priced.quantity = validOrderQuantity(ordered, unit) ? ordered : 1;
      return { ...Object.fromEntries(Object.entries(priced).map(([name, value]) => [key(name), value as Value])), [key("options")]: JSON.stringify(options) };
    },
  };
}
