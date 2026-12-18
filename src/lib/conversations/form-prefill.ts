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
import { checkSelection, emptySelection, hasChoices, selectionInput, selectionSchema, type PrefillSelection } from "./order-selection-prefill";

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
  /** The order's product as the order form shows it (variants, website choices), when one was found. */
  product?: OrderProduct | null;
  /** Its variant, choices, extras and fields the AI is sure of, checked against the product. */
  selection?: PrefillSelection | null;
  /** The discount someone of the business offered the customer and the customer took, with its words (order form only). */
  discount?: PrefillDiscount | null;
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

/** Labels of the details the business's processes ask customers for. */
function workflowFieldLabels(processes: ConversationContext["processes"]) {
  const labels = new Set<string>();
  for (const process of processes) for (const field of [...process.fields.map((f) => f.label), ...process.missing]) labels.add(field);
  for (const known of ["Emri", "Telefoni", "Email", "Qyteti", "Adresa", "Produkti", "Sasia", "Shërbimi", "Data", "Ora", "Kontakti", "Çmimi për njësi"]) labels.delete(known);
  return [...labels].slice(0, 25);
}

/**
 * What the model is asked to fill, written once with Zod: a value and its evidence for every field. The reading
 * stays tolerant, field by field: checkValue keeps a value only when it fits its field, and a bad field is
 * dropped without losing the others, so the contract only describes the shape here.
 */
export const prefillContract = z.object({
  ...Object.fromEntries(PREFILL_FIELDS.map((key) => [key, z.object({ value: z.string(), evidence: z.string() })])),
  // The offer, by meaning: what kind of discount, how much, for which catalog product ("" for the whole order) and the words it was made in.
  discount: z.object({ kind: z.enum(["none", "per_item", "order", "percent"]), value: z.number(), product_id: z.string(), evidence: z.string() }),
});
const schema = modelJsonSchema(prefillContract);

const folded = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();

/**
 * The offer the model read, kept only when it holds together: a known kind and a sensible value, words that really are
 * in the conversation, and the product of this order (or the whole order). The owner still sees and confirms it.
 */
export function checkDiscount(raw: unknown, input: { conversation: string; productId?: string }): PrefillDiscount | null {
  if (!raw || typeof raw !== "object") return null;
  const { kind, value, product_id: productId, evidence } = raw as Record<string, unknown>;
  if (kind !== "per_item" && kind !== "order" && kind !== "percent") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 9_999_999_999 || kind === "percent" && value > 100) return null;
  const words = typeof evidence === "string" ? evidence.trim().slice(0, 200) : "";
  if (words.length < 2 || !folded(input.conversation).includes(folded(words))) return null;
  if (typeof productId === "string" && productId && productId !== input.productId) return null;
  return { kind, value: Math.round(value * 100) / 100, evidence: words };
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
      ? db.from("products").select("id,name,price_amount,currency,description,external_spec").eq("business_id", businessId).eq("is_active", true)
          .is("archived_at", null).not("price_amount", "is", null).order("name").limit(200)
      : Promise.resolve({ data: [] as { id: string; name: string; price_amount: number | null; currency: string | null; description: string | null; external_spec: unknown }[], error: null }),
    db.from("business_calendar_settings").select("timezone").eq("business_id", businessId).maybeSingle(),
  ]);
  if (!context) return null;
  const workflowFields = workflowFieldLabels(context.processes);
  if (messages.error || products.error) throw new Error("prefill_unavailable");
  const timezone = calendar.data?.timezone ?? "Europe/Tirane";
  const now = zonedParts(new Date(), timezone);
  const today = now.date;
  const catalog = (products.data ?? []).map((p) => ({ id: p.id, name: p.name, price: p.price_amount, currency: p.currency,
    description: p.description, spec: p.external_spec }));
  const services = kind === "booking" ? context.forms.booking.services : [];
  const lines = (messages.data ?? []).reverse().map((m) => `${SPEAKERS[m.source as keyof typeof SPEAKERS]}: ${String(m.body).slice(0, 500)}`);
  const collected = collectedValues(context, kind);

  const model: Partial<Record<PrefillKey, { value: string; evidence: string }>> = {};
  let offered: unknown = null;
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
        catalog: catalog.map((p) => ({ id: p.id, name: p.name, price: p.price, ...catalogDetails(p.description, p.spec) })),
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
    if (kind === "order") offered = raw.discount;
  }

  const { fields, missing } = mergePrefill({ kind, collected, model, optional: context.forms.order.optionalCustomer });
  if (fields.name?.source === "agjenti" && context.contact.name?.source === "channel") fields.name = { ...fields.name, source: "kanali" };
  const productId = fields.product_id?.value;
  const discount = kind === "order" ? checkDiscount(offered, { conversation: lines.join("\n"), productId }) : null;
  const picked = kind === "order" && productId
    ? await pickSelection(db, businessId, productId, { lines, today, started }).catch((error: unknown) => {
        // The form still opens with everything else; the owner picks the choices.
        console.error("[form-prefill] selection", error instanceof Error ? error.message.slice(0, 200) : "failed");
        return { product: null, selection: null };
      })
    : null;
  return {
    fields,
    productName: productId ? catalog.find((p) => p.id === productId)?.name ?? context.forms.order.productName : null,
    missing,
    workflowFields,
    scanned: lines.length,
    ...(picked ? picked : {}),
    ...(kind === "order" ? { discount } : {}),
  };
}

/** The route has 60 s; the second reading uses what the first left, and is skipped when too little is left. */
const BUDGET_MS = 55_000;
const SELECTION_MAX_MS = 20_000;

/** The product the conversation names, with the variant and choices the customer clearly made. */
async function pickSelection(db: SupabaseClient, businessId: string, productId: string, input: { lines: string[]; today: string; started: number }) {
  const product = (await loadOrderProducts(db, businessId, { ids: [productId] }))?.[0] ?? null;
  if (!product) return { product: null, selection: null };
  const left = Math.min(SELECTION_MAX_MS, BUDGET_MS - (Date.now() - input.started));
  if (!hasChoices(product) || !input.lines.length || !process.env.OPENAI_API_KEY || left < 5_000) return { product, selection: null };
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: left, maxRetries: 0 });
  const result = await client.responses.create({
    model: modelFor("assistant"), store: false, max_output_tokens: 4000,
    instructions: prompt("agjenti-i-klienteve/zgjedhjet-e-porosise"),
    input: JSON.stringify({ today: input.today, ...selectionInput(product), conversation: input.lines.join("\n") }),
    text: { format: { type: "json_schema", name: "order_selection", strict: true, schema: selectionSchema } },
  });
  if (result.status !== "completed") throw new Error("selection_incomplete");
  const selection = checkSelection(product, JSON.parse(result.output_text));
  return { product, selection: emptySelection(selection) ? null : selection };
}
