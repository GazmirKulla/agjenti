import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { prompt } from "@/lib/ai/prompts/files";
import { zonedParts } from "@/lib/calendar/model";
import { loadOrderProducts, type OrderProduct } from "@/lib/products/order-products";
import { loadConversationContext, type ConversationContext } from "./context";
import { COUNTRY_CODES } from "@/lib/places/countries";
import { countryCurrency } from "@/lib/currency/countries";
import { readOtherPrices } from "@/lib/currency/other-prices";
import { checkSelections, hasChoices, selectionInput, selectionSchema, type PrefillSelection } from "./order-selection-prefill";

/**
 * "Krijo porosi", "Cakto takim" and "Ruaj kontaktin" read the conversation when
 * they open and come back filled: what the agent already collected first, then
 * what the AI finds in the latest messages, checked against the catalog and the
 * calendar. Read-only: nothing is created here; the owner reviews and saves
 * through each form's own route.
 */
export type FormKind = "order" | "booking" | "customer";
export const FORM_KINDS: FormKind[] = ["order", "booking", "customer"];

export const PREFILL_FIELDS = ["name", "phone", "email", "city", "address", "country", "product_id", "quantity", "service_id", "date", "time", "note"] as const;
export type PrefillKey = (typeof PREFILL_FIELDS)[number];
/** agjenti: already known (customer record, last order, agent) · biseda: read from the messages · kanali: the chat account's name. */
export type PrefillValue = { value: string; source: "agjenti" | "biseda" | "kanali"; evidence: string };
export type Prefill = {
  fields: Partial<Record<PrefillKey, PrefillValue>>;
  productName: string | null;
  /** Required fields still empty, in the owner's words. */
  missing: string[];
  /** Extra details the business's workflow asks for (folded into the note). */
  workflowFields: string[];
  scanned: number;
  /** The first item's product as the order form shows it (variants, website choices), when one was found. */
  product?: OrderProduct | null;
  /** Its variant, choices, extras and fields the AI is sure of, checked against the product. */
  selection?: PrefillSelection | null;
  /** Every item of the order, in the order the form shows them (order form only). The first is also in
   * `fields.product_id`, `fields.quantity`, `productName`, `product` and `selection`, for apps that read one item. */
  items?: PrefillItem[];
  /** The discount someone of the business offered the customer and the customer took, with its words (order form only). */
  discount?: PrefillDiscount | null;
  /** The currency the order is paid in, when its products can be ordered in more than one (order form only): the one the
   * prices were given or asked in, else the delivery country's. Absent when nothing in the conversation says it. */
  currency?: PrefillValue | null;
};
export type PrefillItem = {
  productId: PrefillValue;
  /** Null when the conversation does not say how many (the form starts from 1). */
  quantity: PrefillValue | null;
  productName: string | null;
  product: OrderProduct | null;
  selection: PrefillSelection | null;
};
export type PrefillDiscount = { kind: "per_item" | "order" | "percent"; value: number; evidence: string };

const FORM_FIELDS: Record<FormKind, PrefillKey[]> = {
  order: ["product_id", "quantity", "name", "phone", "city", "address", "country", "note"],
  booking: ["service_id", "date", "time", "name", "phone", "email", "note"],
  customer: ["name", "phone"],
};
const REQUIRED: Record<FormKind, [PrefillKey, string][]> = {
  order: [["product_id", "Produkti"], ["name", "Emri"], ["phone", "Telefoni"]],
  booking: [["service_id", "Shërbimi"], ["date", "Data"], ["time", "Ora"], ["name", "Emri"]],
  customer: [["name", "Emri"], ["phone", "Telefoni"]],
};
const MAX: Record<PrefillKey, number> = {
  name: 120, phone: 40, email: 200, city: 120, address: 300, country: 2, product_id: 36, quantity: 10, service_id: 36, date: 10, time: 5, note: 1000,
};
const SPEAKERS = { customer: "klienti", staff: "biznesi", agent: "agjenti" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Catalog = { id: string; name: string }[];

/** One value from the model, kept only when it fits its field. */
export function checkValue(key: PrefillKey, raw: unknown, input: { products: Catalog; services: Catalog; today: string }): string {
  const value = typeof raw === "string" ? raw.trim().slice(0, MAX[key]) : "";
  if (!value) return "";
  switch (key) {
    case "product_id": return UUID.test(value) && input.products.some((p) => p.id === value) ? value : "";
    case "service_id": return UUID.test(value) && input.services.some((s) => s.id === value) ? value : "";
    case "quantity": return /^\d{1,6}(\.\d{1,3})?$/.test(value) && Number(value) > 0 ? String(Number(value)) : "";
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && value >= input.today ? value : "";
    case "time": return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
    case "phone": return /^\+?[\d\s().-]{6,}$/.test(value) && value.replace(/\D/g, "").length >= 6 ? value : "";
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : "";
    // A country code of the list the form shows; the form selects that country.
    case "country": return COUNTRY_CODES.has(value.toUpperCase()) ? value.toUpperCase() : "";
    default: return value;
  }
}

/** What is already known, per form field: the resolved contact (newest of customer record, last order, agent). */
export function collectedValues(context: ConversationContext, kind: FormKind): Partial<Record<PrefillKey, string>> {
  const known = (key: keyof ConversationContext["contact"]) => context.contact[key]?.value ?? "";
  const values: Partial<Record<PrefillKey, string>> = { name: known("name"), phone: known("phone"), email: known("email"), city: known("city"), address: known("address") };
  if (kind === "order") {
    values.product_id = context.forms.order.productId ?? "";
    if (context.forms.order.productId) values.quantity = String(context.forms.order.quantity);
  }
  if (kind === "booking") {
    values.service_id = context.forms.booking.serviceId ?? "";
    values.date = context.forms.booking.date ?? "";
    values.time = context.forms.booking.time ?? "";
  }
  return values;
}

/** What the customer wrote in the conversation wins (it may be newer or a
 * correction); what is already known fills the fields the conversation leaves empty. */
export function mergePrefill(input: {
  kind: FormKind;
  collected: Partial<Record<PrefillKey, string>>;
  model: Partial<Record<PrefillKey, { value: string; evidence: string }>>;
  /** Details the business made optional are never reported missing. */
  optional?: readonly string[];
}): { fields: Prefill["fields"]; missing: string[] } {
  const fields: Prefill["fields"] = {};
  for (const key of FORM_FIELDS[input.kind]) {
    const agent = input.collected[key]?.trim();
    const found = input.model[key];
    if (found?.value) fields[key] = { value: found.value, source: "biseda", evidence: found.evidence.slice(0, 120) };
    else if (agent) fields[key] = { value: agent, source: "agjenti", evidence: "" };
  }
  const missing = REQUIRED[input.kind].filter(([key]) => !fields[key] && !(input.kind === "order" && input.optional?.includes(key))).map(([, label]) => label);
  return { fields, missing };
}

/** At most this many items are read from one conversation. */
export const MAX_PREFILL_ITEMS = 5;
type ItemRead = { product_id: string; quantity: string; evidence: string };

/**
 * The items the model read, kept only when their product is in the catalog; a quantity that is not a valid
 * amount is dropped and the item stays (the owner types it). Whether two items are one line with a quantity
 * or two lines is the model's reading; the server never merges or splits them.
 */
export function checkItems(raw: unknown, input: { products: Catalog; services: Catalog; today: string }): ItemRead[] {
  const items: ItemRead[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (items.length >= MAX_PREFILL_ITEMS) break;
    if (!entry || typeof entry !== "object") continue;
    const { product_id: productId, quantity, evidence } = entry as Record<string, unknown>;
    const id = checkValue("product_id", productId, input);
    if (!id) continue;
    items.push({ product_id: id, quantity: checkValue("quantity", quantity, input), evidence: typeof evidence === "string" ? evidence.trim().slice(0, 120) : "" });
  }
  return items;
}

/** Labels of the details the business's processes ask customers for. */
function workflowFieldLabels(processes: ConversationContext["processes"]) {
  const labels = new Set<string>();
  for (const process of processes) for (const field of [...process.fields.map((f) => f.label), ...process.missing]) labels.add(field);
  for (const known of ["Emri", "Telefoni", "Email", "Qyteti", "Adresa", "Produkti", "Sasia", "Shërbimi", "Data", "Ora", "Kontakti", "Çmimi për njësi"]) labels.delete(known);
  return [...labels].slice(0, 25);
}

/** The fields the model fills one by one; the order's products and quantities come as `items`. */
const MODEL_FIELDS = PREFILL_FIELDS.filter((key) => key !== "product_id" && key !== "quantity");

/**
 * What the model is asked to fill, written once with Zod: a value and its evidence for every field, and the
 * order's items. The reading stays tolerant, field by field and item by item: checkValue and checkItems keep a
 * value only when it fits, and a bad one is dropped without losing the others, so the contract only describes the shape here.
 */
export const prefillContract = z.object({
  ...Object.fromEntries(MODEL_FIELDS.map((key) => [key, z.object({ value: z.string(), evidence: z.string() })])),
  // The order's items, by meaning: the catalog product, how many and the words they were asked in.
  items: z.array(z.object({ product_id: z.string(), quantity: z.string(), evidence: z.string() })),
  // The offer, by meaning: what kind of discount, how much, for which catalog product ("" for the whole order) and the words it was made in.
  discount: z.object({ kind: z.enum(["none", "per_item", "order", "percent"]), value: z.number(), product_id: z.string(), evidence: z.string() }),
  // The currency the customer pays in, as an ISO 4217 code, and the words that show it ("" when the conversation does not).
  currency: z.object({ value: z.string(), evidence: z.string() }),
});
const schema = modelJsonSchema(prefillContract);

const folded = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();

/**
 * The offer the model read, kept only when it holds together: a known kind and a sensible value, words that really are
 * in the conversation, and a product of this order (or the whole order). The owner still sees and confirms it.
 */
export function checkDiscount(raw: unknown, input: { conversation: string; productIds: string[] }): PrefillDiscount | null {
  if (!raw || typeof raw !== "object") return null;
  const { kind, value, product_id: productId, evidence } = raw as Record<string, unknown>;
  if (kind !== "per_item" && kind !== "order" && kind !== "percent") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 9_999_999_999 || kind === "percent" && value > 100) return null;
  const words = typeof evidence === "string" ? evidence.trim().slice(0, 200) : "";
  if (words.length < 2 || !folded(input.conversation).includes(folded(words))) return null;
  if (typeof productId === "string" && productId && !input.productIds.includes(productId)) return null;
  return { kind, value: Math.round(value * 100) / 100, evidence: words };
}

/**
 * The order's currency, only when its products can be ordered in more than one (otherwise there is nothing to choose)
 * and every product has a price in it, never converted: the one the model read in the conversation, else the
 * currency of the delivery country (Kosovo → euro). The words are the conversation's, or the country's.
 */
export function checkCurrency(raw: unknown, input: { conversation: string; products: (Pick<OrderProduct, "currency" | "currencies"> | null)[];
  country?: PrefillValue | null }): PrefillValue | null {
  const products = input.products.filter((p): p is Pick<OrderProduct, "currency" | "currencies"> => Boolean(p));
  if (!products.length || products.length !== input.products.length) return null;
  const codes = (p: Pick<OrderProduct, "currency" | "currencies">) => [...(p.currency ? [p.currency] : []), ...(p.currencies ?? [])];
  const offered = codes(products[0]).filter((code) => products.every((p) => codes(p).includes(code)));
  if (offered.length < 2) return null;
  const read = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const code = typeof read.value === "string" ? read.value.trim().toUpperCase() : "";
  const words = typeof read.evidence === "string" ? read.evidence.trim().slice(0, 120) : "";
  if (offered.includes(code) && words.length >= 1 && folded(input.conversation).includes(folded(words)))
    return { value: code, source: "biseda", evidence: words };
  const byCountry = countryCurrency(input.country?.value);
  if (byCountry && offered.includes(byCountry)) return { value: byCountry, source: input.country!.source, evidence: input.country!.evidence || input.country!.value };
  return null;
}

const DESCRIPTION_MAX = 400, CHOICES_MAX = 6, VALUES_MAX = 80;
/** A catalog product's description and the choices its website declares (label and values), shortened for the model. */
export function catalogDetails(description: unknown, spec: unknown): { description?: string; choices?: { label: string; values: string[] }[] } {
  const text = typeof description === "string" ? description.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX) : "";
  const options = spec && typeof spec === "object" && Array.isArray((spec as { options?: unknown }).options) ? (spec as { options: unknown[] }).options : [];
  const choices = options.slice(0, CHOICES_MAX).flatMap((raw) => {
    const option = raw && typeof raw === "object" ? raw as { label?: unknown; values?: unknown } : null;
    const label = typeof option?.label === "string" ? option.label.trim().slice(0, 60) : "";
    const values = Array.isArray(option?.values) ? option.values.flatMap((v) => {
      const name = v && typeof v === "object" ? (v as { name?: unknown }).name : null;
      return typeof name === "string" && name.trim() ? [name.trim().slice(0, 60)] : [];
    }).slice(0, VALUES_MAX) : [];
    return label && values.length ? [{ label, values }] : [];
  });
  return { ...(text ? { description: text } : {}), ...(choices.length ? { choices } : {}) };
}

/** Null when the conversation is not in this business. */
export async function prefillForm(db: SupabaseClient, businessId: string, conversationId: string, kind: FormKind): Promise<Prefill | null> {
  const started = Date.now();
  // The context, messages, catalog and calendar are read at once; only the workflow
  // labels wait for the context. The model call is the slow part, so it gets the
  // rest of the time the app waits (see PREFILL_TIMEOUT in the mobile app).
  const [context, messages, products, calendar] = await Promise.all([
    loadConversationContext(db, businessId, conversationId),
    db.from("messages").select("source,body,created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .not("body", "is", null).in("source", ["customer", "staff", "agent"]).order("created_at", { ascending: false }).limit(40),
    kind === "order"
      ? db.from("products").select("id,name,price_amount,currency,other_prices,description,external_spec").eq("business_id", businessId).eq("is_active", true)
          .is("archived_at", null).not("price_amount", "is", null).order("name").limit(200)
      : Promise.resolve({ data: [] as { id: string; name: string; price_amount: number | null; currency: string | null; other_prices: unknown; description: string | null; external_spec: unknown }[], error: null }),
    db.from("business_calendar_settings").select("timezone").eq("business_id", businessId).maybeSingle(),
  ]);
  if (!context) return null;
  const workflowFields = workflowFieldLabels(context.processes);
  if (messages.error || products.error) throw new Error("prefill_unavailable");
  const timezone = calendar.data?.timezone ?? "Europe/Tirane";
  const now = zonedParts(new Date(), timezone);
  const today = now.date;
  const catalog = (products.data ?? []).map((p) => ({ id: p.id, name: p.name, price: p.price_amount, currency: p.currency,
    otherPrices: readOtherPrices(p.other_prices, p.currency), description: p.description, spec: p.external_spec }));
  const services = kind === "booking" ? context.forms.booking.services : [];
  const lines = (messages.data ?? []).reverse().map((m) => `${SPEAKERS[m.source as keyof typeof SPEAKERS]}: ${String(m.body).slice(0, 500)}`);
  const collected = collectedValues(context, kind);

  const model: Partial<Record<PrefillKey, { value: string; evidence: string }>> = {};
  let offered: unknown = null;
  let paidIn: unknown = null;
  let read: ItemRead[] = [];
  if (lines.length && process.env.OPENAI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 40_000, maxRetries: 0 });
    const result = await client.responses.create({
      model: modelFor("assistant"), store: false, max_output_tokens: 4000,
      instructions: prompt("agjenti-i-klienteve/plotesimi-i-formave"),
      input: JSON.stringify({
        form: kind,
        today,
        now: now.time,
        timezone,
        // Two products may share a name's words ("puzzle"): what each is for and what can be chosen for it tell them apart.
        catalog: catalog.map((p) => ({ id: p.id, name: p.name, price: p.price, currency: p.currency,
          ...(Object.keys(p.otherPrices).length ? { other_prices: p.otherPrices } : {}), ...catalogDetails(p.description, p.spec) })),
        services,
        workflow_fields: workflowFields,
        collected: Object.fromEntries(Object.entries(collected).filter(([, value]) => value)),
        conversation: lines.join("\n"),
      }),
      text: { format: { type: "json_schema", name: "form_prefill", strict: true, schema } },
    });
    if (result.status !== "completed") throw new Error("prefill_incomplete");
    const raw = JSON.parse(result.output_text) as Record<string, { value?: unknown; evidence?: unknown }>;
    for (const key of FORM_FIELDS[kind]) {
      const value = checkValue(key, raw[key]?.value, { products: catalog, services, today });
      if (value) model[key] = { value, evidence: typeof raw[key]?.evidence === "string" ? String(raw[key].evidence).trim() : "" };
    }
    if (kind === "order") {
      offered = raw.discount;
      paidIn = raw.currency;
      read = checkItems(raw.items, { products: catalog, services, today });
      // The first item is the form's product and quantity, as it always was for apps that read one item.
      if (read[0]) {
        model.product_id = { value: read[0].product_id, evidence: read[0].evidence };
        if (read[0].quantity) model.quantity = { value: read[0].quantity, evidence: read[0].evidence };
      }
    }
  }

  const { fields, missing } = mergePrefill({ kind, collected, model, optional: context.forms.order.optionalCustomer });
  if (fields.name?.source === "agjenti" && context.contact.name?.source === "channel") fields.name = { ...fields.name, source: "kanali" };
  const base = { fields, missing, workflowFields, scanned: lines.length };
  if (kind !== "order") return { ...base, productName: null };

  // The items as read; with none, the one product the agent already collected, if any.
  const productName = (id: string) => catalog.find((p) => p.id === id)?.name ?? (id === context.forms.order.productId ? context.forms.order.productName : null);
  const value = (v: string, evidence: string, source: PrefillValue["source"]): PrefillValue => ({ value: v, source, evidence: evidence.slice(0, 120) });
  const items: Omit<PrefillItem, "product" | "selection">[] = read.length
    ? read.map((item) => ({ productId: value(item.product_id, item.evidence, "biseda"), quantity: item.quantity ? value(item.quantity, item.evidence, "biseda") : null, productName: productName(item.product_id) }))
    : fields.product_id ? [{ productId: fields.product_id, quantity: fields.quantity ?? null, productName: productName(fields.product_id.value) }] : [];
  const discount = checkDiscount(offered, { conversation: lines.join("\n"), productIds: items.map((item) => item.productId.value) });
  const picked = items.length
    ? await pickSelections(db, businessId, items.map((item) => ({ productId: item.productId.value, quantity: item.quantity?.value ?? "", evidence: item.productId.evidence })), { lines, today, started })
        .catch((error: unknown) => {
          // The form still opens with everything else; the owner picks the choices.
          console.error("[form-prefill] selection", error instanceof Error ? error.message.slice(0, 200) : "failed");
          return items.map(() => ({ product: null, selection: null }));
        })
    : [];
  const full: PrefillItem[] = items.map((item, i) => ({ ...item, ...picked[i] }));
  const currency = checkCurrency(paidIn, { conversation: lines.join("\n"), products: full.map((item) => item.product), country: fields.country });
  return {
    ...base,
    productName: full[0]?.productName ?? null,
    ...(full[0] ? { product: full[0].product, selection: full[0].selection } : {}),
    items: full,
    discount,
    currency,
  };
}

/** The route has 60 s; the second reading uses what the first left, and is skipped when too little is left. */
const BUDGET_MS = 55_000;
const SELECTION_MAX_MS = 20_000;

/**
 * The products of the items the conversation names, with the variant and choices the customer clearly made for
 * each: one reading for all the items that have choices, so the time and the cost do not grow with the items.
 */
async function pickSelections(db: SupabaseClient, businessId: string, items: { productId: string; quantity: string; evidence: string }[],
  input: { lines: string[]; today: string; started: number }): Promise<{ product: OrderProduct | null; selection: PrefillSelection | null }[]> {
  const loaded = await loadOrderProducts(db, businessId, { ids: [...new Set(items.map((item) => item.productId))] });
  const products = items.map((item) => loaded?.find((p) => p.id === item.productId) ?? null);
  const none = () => products.map((product) => ({ product, selection: null }));
  // Only the items with something to pick are asked; the others keep their place (null) in the answer.
  const asked = products.map((product) => (product && hasChoices(product) ? product : null));
  const left = Math.min(SELECTION_MAX_MS, BUDGET_MS - (Date.now() - input.started));
  if (!asked.some(Boolean) || !input.lines.length || !process.env.OPENAI_API_KEY || left < 5_000) return none();
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: left, maxRetries: 0 });
  const result = await client.responses.create({
    model: modelFor("assistant"), store: false, max_output_tokens: 6000,
    instructions: prompt("agjenti-i-klienteve/zgjedhjet-e-porosise"),
    input: JSON.stringify({
      today: input.today,
      items: items.flatMap((item, i) => {
        const product = asked[i];
        return product ? [{ item: i + 1, quantity: item.quantity, words: item.evidence, ...selectionInput(product) }] : [];
      }),
      conversation: input.lines.join("\n"),
    }),
    text: { format: { type: "json_schema", name: "order_selection", strict: true, schema: selectionSchema } },
  });
  if (result.status !== "completed") throw new Error("selection_incomplete");
  const selections = checkSelections(asked, JSON.parse(result.output_text));
  return products.map((product, i) => ({ product, selection: selections[i] }));
}
