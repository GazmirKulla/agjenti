import { messageUnderstanding } from "@/lib/conversations/understanding/context";
import { createHash, randomUUID } from "node:crypto";
import { foldText, type ConversationStatePayload } from "@/lib/workflows/state";
import { matchingCatalogNames } from "./match-name";
import { slotPriceText } from "./pricing";
import type { CurrencyPrices } from "@/lib/currency/other-prices";
import { validValue, type FieldType } from "@/lib/workflows/context";

export type ReferenceProduct = { id: string; name: string; sku?: string | null; price_amount?: number | null; currency?: string | null; price_mode?: "fixed" | "from" | "range" | "request";
  /** Upper end of a "range" price, and what the price is for (m³, copë…). */
  price_max?: number | null; price_unit?: string | null };
export type PresentedEntity = {
  id: string;
  kind: "product" | "service";
  displayOrder: number;
  sourceTurn: string;
  name: string;
  price: number | null;
  currency: string | null;
};
/** Conversation-level presentation evidence, not another selected-entity/fact store.
 * The order's product_id and visual binding remain the selection authorities.
 * Products and services use the same evidence rules, never each other's list. */
export type EntityPresentation = {
  businessId: string;
  sourceTurn: string;
  expiresAt: number;
  replyHash: string;
  previewHash: string;
  entities: PresentedEntity[];
};
export const MAX_PRESENTED_ENTITIES = 10;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** What stands where a slot named no item or price of the catalog. Never for a customer: a reply holding one is refused (respond.ts). */
export const UNVERIFIED_SLOTS = { product: "[produkt i paverifikuar]", service: "[shërbim i paverifikuar]", price: "[çmim i paverifikuar]" } as const;

const FORMATTING = /[*_~"“”„«»]+/g;
/** The same name with other case endings ("Bluzën me Personazhe" for "Bluza me Personazhe"): as many words, each alike but for its end. */
function sameName(written: string[], name: string[]) {
  return written.length === name.length && name.every((word, index) => {
    const a = foldText(word), b = foldText(written[index].replace(FORMATTING, "")), longer = Math.max(a.length, b.length);
    let shared = 0;
    while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
    return shared === longer || shared >= 3 && shared >= longer * 2 / 3;
  });
}
/** The name the reply also wrote itself right before that item's slot goes, whatever its ending or formatting (Zana
 * Store, 2026-12-13: "*Bluzën me Personazhe* Bluza me Personazhe"): the server writes the name. */
function dropNameBeforeSlot(text: string, product: ReferenceProduct, kind: PresentedEntity["kind"]) {
  const name = product.name.trim().split(/\s+/), slot = `[[${kind}:${product.id}]]`;
  const wordsBefore = new RegExp(`(^|[\\s(])((?:\\S+[ \\t]+){${name.length - 1}}\\S+)[ \\t]+$`);
  const [first, ...rest] = text.split(slot);
  return rest.reduce((out, part) => {
    const found = out.match(wordsBefore);
    return `${found && sameName(found[2].split(/[ \t]+/), name) ? out.slice(0, found.index! + found[1].length) : out}${slot}${part}`;
  }, first);
}

/** Only explicit catalog slots count as presentation evidence. Plain model text
 * is never parsed into selected IDs. Unknown/duplicate slots cannot add entities.
 * The slot is a server format: a malformed one (single or unbalanced brackets) is still
 * replaced, so an identifier never reaches the customer. */
export function renderProductReferences(text: string, catalog: readonly ReferenceProduct[], kind: PresentedEntity["kind"] = "product") {
  const products: ReferenceProduct[] = [];
  let repeated = false;
  const slots = new RegExp(`\\[\\[?\\s*${kind}\\s*:\\s*([^\\]\\[\\s,;.!?()]+)\\s*\\]?\\]?`, "g");
  // The name the model also wrote right next to its slot is said once (Zana Store, 2026-12-10: "Puzzle me
  // Personazhe Puzzle me Personazhe"): the server writes the name, so the copy beside the slot goes.
  const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  text = catalog.reduce((current, product) => product.name.trim().length < 2 ? current : current
    .replace(new RegExp(`(\\[\\[\\s*${kind}\\s*:\\s*${escaped(product.id)}\\s*\\]\\])[ \\t]+${escaped(product.name.trim())}(?![\\p{L}\\p{N}])`, "giu"), "$1")
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(product.name.trim())}[ \\t]+(\\[\\[\\s*${kind}\\s*:\\s*${escaped(product.id)}\\s*\\]\\])`, "giu"), "$1"), text);
  text = catalog.reduce((current, product) => product.name.trim().length < 2 ? current : dropNameBeforeSlot(current, product, kind), text);
  const prose = foldText(text.replace(slots, ""));
  const untrackedName = catalog.some(p => p.name.length >= 2 && new RegExp(`(?:^|[^a-z0-9])${foldText(p.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`).test(prose));
  const reply = text.replace(slots, (_slot, id: string) => {
    const product = catalog.find(p => p.id === id);
    if (!product) return UNVERIFIED_SLOTS[kind];
    if (!products.some(p => p.id === id)) {
      if (products.length === MAX_PRESENTED_ENTITIES) return "[produkt shtesë — kërko listë më të shkurtër]";
      products.push(product);
    } else repeated = true;
    return product.name;
  });
  // A mixed/repeated list has no trustworthy ordinal order. Keep the answer,
  // but require explicit customer names instead of inventing presentation evidence.
  return { reply, presentedProducts: untrackedName || repeated && products.length > 1 ? [] : products };
}

/** The catalog price where the reply placed a [[price:id]] slot: the server writes every price, the model only
 * places it, and only where the customer needs it (a name slot alone is just the name). An unknown id, or a
 * malformed slot, never reaches the customer as an identifier. [[price@EUR:id]] and [[price@EUR:id:name]] write the
 * business's own price in that currency (otherCurrencyPrices); one it does not have is refused, never converted.
 * A product whose variants' prices are given each one (priceDisplay "each") has no price of its own: its slot, a
 * range, is refused and the reply is written again with each variant's (Zana Store, 2026-12-19: "2200–2700 Lek"
 * for two formats of 2200 and 2700). */
export function renderPriceSlots(text: string, catalog: readonly (ReferenceProduct & { variantPrices?: Record<string, number>; otherCurrencyPrices?: Record<string, CurrencyPrices>; priceDisplay?: "each" | "range" })[]) {
  const spaced = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  /** The item and, for a currency other than its own, that currency's prices; undefined for the item's own. */
  const priced = (id: string, code: string | undefined) => {
    const item = catalog.find(p => p.id === id);
    const own = item?.currency?.trim().toUpperCase();
    const asked = code?.trim().toUpperCase();
    if (!item || !own) return null;
    if (!asked || asked === own) return { item, currency: item.currency!.trim(), other: undefined };
    return { item, currency: asked, other: item.otherCurrencyPrices?.[asked] ?? {} };
  };
  // A variant's price: [[price:id:name]] with the variant's name exactly as the product's variantPrices give it (or,
  // in another currency, as that currency's variants give it). A name that is not one of them is not guessed at
  // (Zana Store, 2026-12-10: every format got the product's price).
  const variantPrice = (id: string, name: string, code?: string) => {
    const found = priced(id, code);
    const prices = (found?.other ? found.other.variants : found?.item.variantPrices) ?? {};
    const key = Object.keys(prices).find(candidate => spaced(candidate) === spaced(name));
    if (!found || key === undefined) return UNVERIFIED_SLOTS.price;
    return `${prices[key]} ${found.currency}`;
  };
  // Slots listed one after the other that all say the same amount say it once (Zana Store, 2026-12-13: "2, 4, 6 dhe
  // 8: 1200 ALL, 1200 ALL, 1200 ALL dhe 1200 ALL"). Only a comma or a short joining word stands between them.
  const variantSlot = /\[\[\s*price\s*(?:@\s*([A-Za-z]{3})\s*)?:\s*([^\]\[\s:]+)\s*:\s*([^\]\[]+?)\s*\]\]/g;
  const slot = "\\[\\[\\s*price\\s*(?:@\\s*[A-Za-z]{3}\\s*)?:\\s*[^\\]\\[\\s:]+\\s*:\\s*[^\\]\\[]+?\\s*\\]\\]";
  const prices = (part: string) => [...part.matchAll(variantSlot)].map(match => variantPrice(match[2], match[3], match[1]));
  const once = text.replace(new RegExp(`${slot}(?:(?:,[ \\t]*|[ \\t]+)(?:\\p{L}{1,4}[ \\t]+)?${slot})+`, "gu"), run => {
    const amounts = prices(run);
    return amounts.every(amount => amount === amounts[0]) ? amounts[0] : run;
  });
  const variantText = once.replace(variantSlot, (_slot, code: string | undefined, id: string, name: string) => variantPrice(id, name, code));
  return variantText.replace(/\[\[?\s*price\s*(?:@\s*([A-Za-z]{3})\s*)?:\s*([^\]\[\s,;.!?()]+)\s*\]?\]?/g, (_slot, code: string | undefined, id: string) => {
    const found = priced(id, code);
    if (!found) return catalog.some(p => p.id === id) && !code ? "sipas kërkesës" : UNVERIFIED_SLOTS.price;
    if (found.item.priceDisplay === "each") return UNVERIFIED_SLOTS.price;
    if (found.other) {
      const { price, price_max } = found.other;
      if (price === undefined) return UNVERIFIED_SLOTS.price;
      return price_max !== undefined && price_max !== price ? `${price}–${price_max} ${found.currency}` : `${price} ${found.currency}`;
    }
    const item = found.item;
    return slotPriceText({ ...item, price_amount: item.price_amount ?? null, currency: item.currency ?? null }) ?? "sipas kërkesës";
  });
}

export function recordEntityPresentation(state: ConversationStatePayload, businessId: string, reply: string, products?: readonly ReferenceProduct[], kind: PresentedEntity["kind"] = "product") {
  if (!products?.length || products.length > MAX_PRESENTED_ENTITIES || products.some(p => !reply.includes(p.name))) return;
  const sourceTurn = randomUUID();
  state.entityPresentation = {
    businessId, sourceTurn, expiresAt: Date.now() + 15 * 60_000,
    replyHash: hash(reply), previewHash: hash(reply.slice(0, 1200)),
    entities: products.slice(0, MAX_PRESENTED_ENTITIES).map((p, index) => ({
      id: p.id, kind, displayOrder: index + 1, sourceTurn, name: p.name,
      price: typeof p.price_amount === "number" && Number.isFinite(p.price_amount) ? p.price_amount : null,
      currency: p.currency?.trim().toUpperCase() || null,
    })),
  };
}

/** Final composed reply, one ordinal namespace. Do not privilege products over
 * services when separate informational adapters contributed a mixed list. */
export function recordReplyPresentation(state: ConversationStatePayload, businessId: string, result: {
  reply: string; presentedProducts?: readonly ReferenceProduct[]; presentedServices?: readonly ReferenceProduct[];
}) {
  if (result.presentedProducts?.length && result.presentedServices?.length) {
    delete state.entityPresentation;
    return;
  }
  recordEntityPresentation(state, businessId, result.reply, result.presentedServices?.length ? result.presentedServices : result.presentedProducts,
    result.presentedServices?.length ? "service" : "product");
}

/** A visual path can compose several knowledge replies. Retain their real order,
 * never the metadata of only the last adapter. Ambiguous repeated lists fail closed. */
export function combineProductPresentations(reply: string, parts: { reply: string; presentedProducts?: readonly ReferenceProduct[] }[]) {
  const ordered = parts.filter(part => part.presentedProducts?.length && reply.includes(part.reply))
    .sort((a, b) => reply.indexOf(a.reply) - reply.indexOf(b.reply));
  const products = ordered.flatMap(part => part.presentedProducts ?? []);
  return new Set(products.map(p => p.id)).size === products.length && products.length <= MAX_PRESENTED_ENTITIES ? products : [];
}

/** Negated names are not positive choices. Unparseable corrections fail closed. */
export function positiveEntityText(message: string): { text: string; correction: boolean } {
  const meaning = messageUnderstanding(message);
  return { text: meaning.positiveEntityText, correction: meaning.correction && meaning.referenceKind !== null };
}

function relativeReference(message: string): { kind: "ordinal"; index: number } | { kind: "cheapest" | "this" | "other" | "ambiguous" } | null {
  const m = messageUnderstanding(message);
  if (m.referenceMode === "none") return null;
  if (m.referenceMode === "ordinal") return m.referenceIndex === null ? { kind: "ambiguous" } : { kind: "ordinal", index: m.referenceIndex };
  return { kind: m.referenceMode };
}
export const isEntityReference = (message: string) => Boolean(relativeReference(message) || positiveEntityText(message).correction);

/** A kind hint is not identity or permission. The resolver still verifies the
 * tenant, freshness, delivery and current active catalog before selecting. */
export function referenceEntityKind(message: string, state?: ConversationStatePayload | null): PresentedEntity["kind"] | undefined {
  const kind = messageUnderstanding(message).referenceKind;
  if (kind) return kind;
  const entities = state?.entityPresentation?.entities;
  const kinds = new Set(Array.isArray(entities) ? entities.map(entity => entity.kind) : []);
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** A typed literal or bare SKU can answer a pending field. Explicit entity
 * navigation still wins; free-text names retain the existing W3 disambiguation. */
export function isBareCollectionValue(message: string, fieldType: FieldType | undefined, catalog: readonly Pick<ReferenceProduct, "sku">[] = []) {
  if (!fieldType || isEntityReference(message)) return false;
  const text = message.trim();
  return fieldType !== "text" && fieldType !== "photo" && validValue(text, fieldType)
    || catalog.some(product => product.sku && foldText(product.sku) === foldText(text));
}

export type ProductResolution = { status: "none" } | { status: "selected"; product: ReferenceProduct; via: "name" | "ordinal" | "cheapest" | "this" | "other" | "correction" | "verified_id" }
  | { status: "clarify"; reason: string; reply: string };
const clarify = (reason: string, reply = "Cilin produkt dëshiron? Shkruaj emrin e plotë; zgjedhja e mëparshme nuk u ndryshua."): ProductResolution => ({ status: "clarify", reason, reply });

/** Pure resolver: catalog must be loaded server-side with tenant + active filters.
 * Price comparisons use current catalog values, never a model's price claim. */
export async function resolveProductReference(args: {
  businessId: string; message: string; products: readonly ReferenceProduct[];
  state?: ConversationStatePayload | null; deliveredReply?: string | null; mode?: "test" | "production";
  verifiedId?: string;
  /** Server-derived pending field: bare SKU-shaped values belong to collection.
   * Explicit `sku ...`, named corrections and relative choices remain navigation. */
  collectingField?: FieldType;
}, kind: PresentedEntity["kind"] = "product"): Promise<ProductResolution> {
  if (args.verifiedId) {
    const product = args.products.find(p => p.id === args.verifiedId);
    return product ? { status: "selected", product, via: "verified_id" } : clarify("unavailable", "Produkti nuk është më aktiv ose i disponueshëm në këtë biznes. Shkruaj një produkt tjetër.");
  }
  const positive = positiveEntityText(args.message);
  const relative = relativeReference(args.message);
  if (isBareCollectionValue(args.message, args.collectingField, args.products)) return { status: "none" };
  if (relative?.kind === "ambiguous") return clarify("ambiguous_reference");
  if (!relative) {
    const text = foldText(positive.text).trim();
    const sku = args.products.filter(p => p.sku && foldText(p.sku) === text);
    const matches = sku.length ? sku : positive.text ? await matchingCatalogNames([...args.products], positive.text) : [];
    if (matches.length > 1) return clarify("multiple_matches");
    if (matches.length === 1) return { status: "selected", product: matches[0], via: positive.correction ? "correction" : "name" };
    return positive.correction ? clarify("unknown_correction") : { status: "none" };
  }
  const presentation = args.state?.entityPresentation;
  const last = args.state?.recentMessages?.at(-1);
  if (!presentation || presentation.businessId !== args.businessId || !Number.isFinite(presentation.expiresAt) || presentation.expiresAt <= Date.now()
    || last?.role !== "assistant" || hash(last.content) !== presentation.previewHash
    || args.mode !== "test" && (!args.deliveredReply || hash(args.deliveredReply) !== presentation.replyHash))
    return clarify("stale_reference", "Lista e mëparshme nuk është më një referencë e sigurt. Shkruaj emrin e produktit ose kërko një listë të re.");
  const entries = presentation.entities;
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_PRESENTED_ENTITIES
    || entries.some((p, i) => p.kind !== kind || p.sourceTurn !== presentation.sourceTurn || p.displayOrder !== i + 1)
    || new Set(entries.map(p => p.id)).size !== entries.length) return clarify("invalid_presentation");
  const current = entries.map(entry => args.products.find(p => p.id === entry.id));
  let product: ReferenceProduct | undefined;
  if (relative.kind === "ordinal") product = current[relative.index - 1];
  if (relative.kind === "this") {
    if (entries.length !== 1) return clarify("ambiguous_reference");
    product = current[0];
  }
  if (relative.kind === "other") {
    const selected = selectedEntityId(args.state, kind);
    // A binary list and an authoritative selected entity are both required.
    if (entries.length !== 2 || !selected || !entries.some(entry => entry.id === selected)) return clarify("ambiguous_reference");
    product = current.find(item => item && item.id !== selected);
  }
  if (relative.kind === "cheapest") {
    if (current.some(p => !p)) return clarify("unavailable");
    if (current.some(p => typeof p!.price_amount !== "number" || !Number.isFinite(p!.price_amount) || p!.price_amount! < 0 || !p!.currency?.trim()))
      return clarify("missing_price", "Nuk kam çmim dhe monedhë të verifikuar për të gjitha produktet e listës. Cilin produkt dëshiron me emër?");
    if (new Set(current.map(p => p!.currency!.trim().toUpperCase())).size !== 1) return clarify("mixed_currencies", "Produktet kanë monedha të ndryshme; nuk mund të përcaktoj më të lirin pa një kurs këmbimi. Cilin dëshiron?");
    if (current.some((p, i) => p!.price_amount !== entries[i].price || p!.currency!.trim().toUpperCase() !== entries[i].currency)) return clarify("price_changed", "Çmimet kanë ndryshuar nga lista e mëparshme. Kërko një listë të përditësuar ose zgjidh me emër.");
    const price = Math.min(...current.map(p => p!.price_amount!));
    const cheapest = current.filter(p => p!.price_amount === price);
    if (cheapest.length !== 1) return clarify("tied_prices", "Disa produkte kanë të njëjtin çmim më të ulët. Cilin dëshiron me emër?");
    product = cheapest[0];
  }
  return product ? { status: "selected", product, via: relative.kind } : clarify("unavailable", "Produkti i referuar nuk është më aktiv ose nuk gjendet në këtë listë. Shkruaj emrin e një produkti aktiv.");
}

function selectedEntityId(state: ConversationStatePayload | null | undefined, kind: PresentedEntity["kind"]) {
  const instance = state?.runtime?.focusId ? state.runtime.instances[state.runtime.focusId] : undefined;
  if (instance) {
    const suffix = kind === "product" ? "_productId" : "_serviceId";
    const fact = Object.values(instance.facts).find(f => typeof f.value === "string" && f.fieldId.endsWith(suffix));
    if (typeof fact?.value === "string") return fact.value;
  }
  return kind === "product" ? state?.product_id : undefined;
}
export async function resolveServiceReference(args: Omit<Parameters<typeof resolveProductReference>[0], "products"> & { services: readonly ReferenceProduct[] }) {
  const result = await resolveProductReference({ ...args, products: args.services }, "service");
  if (result.status === "selected") return { status: result.status, service: result.product, via: result.via };
  if (result.status === "clarify") return { ...result, reply: "Cilin shërbim dëshiron? Shkruaj emrin e plotë ose kërko një listë të re; zgjedhja e mëparshme nuk u ndryshua." };
  return result;
}
