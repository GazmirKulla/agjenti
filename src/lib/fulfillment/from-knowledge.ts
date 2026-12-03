import { randomUUID } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import { withAiUsage } from "@/lib/ai/usage";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { prompt } from "@/lib/ai/prompts/files";
import { DELIVERY_FIELDS, FEE_MODES, fulfillmentConfigError, METHOD_KINDS, PAYMENT_KINDS, type FulfillmentConfig, type FulfillmentMethod, type PaymentMethod } from "./model";

/**
 * Cilësimet → Dorëzimi dhe pagesa → «Plotëso nga njohuritë»: the delivery and payment the business's active knowledge
 * describes, read by meaning, as a draft the owner reviews before saving. Only what an entry states, with a quote the
 * server finds in that entry, is kept. Reads only; nothing is saved here.
 */
export const FULFILLMENT_FROM_KNOWLEDGE_PROMPT = () => prompt("burimet/dorezimi-nga-njohurite");
export class ProposalUnavailable extends Error {}

export type KnowledgeSource = { id: string; title: string; stamp: string; evidence: string };
export type FulfillmentProposal = { config: FulfillmentConfig; sources: KnowledgeSource[] };
type Entry = { id: string; title: string; body: string; updated_at: string };

const nullableNumber = { type: ["number", "null"] }, nullableString = { type: ["string", "null"] };
const schema = { type: "object", additionalProperties: false, required: ["methods", "payments", "sources"], properties: {
  methods: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["kind", "label", "feeMode", "flatFee", "freeAbove", "eta", "zones", "asks", "payments", "evidence"], properties: {
      kind: { type: "string", enum: [...METHOD_KINDS] }, label: { type: "string" }, feeMode: { type: "string", enum: [...FEE_MODES] },
      flatFee: nullableNumber, freeAbove: nullableNumber, eta: nullableString,
      zones: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "fee", "isFallback"], properties: {
        label: { type: "string" }, fee: { type: "number" }, isFallback: { type: "boolean" } } } },
      asks: { type: "array", items: { type: "string", enum: [...DELIVERY_FIELDS] } },
      payments: { type: "array", items: { type: "string" } }, evidence: { type: "string" } } } },
  payments: { type: "array", items: { type: "object", additionalProperties: false, required: ["kind", "label", "instructions", "evidence"], properties: {
    kind: { type: "string", enum: [...PAYMENT_KINDS] }, label: { type: "string" }, instructions: nullableString, evidence: { type: "string" } } } },
  sources: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "evidence"], properties: {
    index: { type: "integer" }, evidence: { type: "string" } } } },
} };

const clean = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const fee = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1_000_000 ? Math.round(value * 100) / 100 : null;
const same = (a: string, b: string) => a.trim().toLocaleLowerCase("sq") === b.trim().toLocaleLowerCase("sq");

/** Keeps from the model's answer only what the entries state: each item with a quote found in an entry, valid values. */
export function readProposal(raw: unknown, entries: Entry[]): FulfillmentProposal {
  const answer = (raw ?? {}) as { methods?: unknown; payments?: unknown; sources?: unknown };
  if (!Array.isArray(answer.methods) || !Array.isArray(answer.payments) || !Array.isArray(answer.sources)) throw new ProposalUnavailable();
  const quoted = (evidence: unknown) => typeof evidence === "string" && evidence.trim().length >= 3 && entries.some(e => e.body.includes(evidence) || e.title.includes(evidence));

  const payments: PaymentMethod[] = [];
  for (const p of answer.payments as Record<string, unknown>[]) {
    const label = clean(p?.label, 80);
    if (!label || !quoted(p.evidence) || !PAYMENT_KINDS.includes(p.kind as PaymentMethod["kind"]) || payments.some(x => same(x.label, label))) continue;
    payments.push({ id: randomUUID(), kind: p.kind as PaymentMethod["kind"], label, instructions: clean(p.instructions, 500), isActive: true });
  }

  const methods: FulfillmentMethod[] = [];
  for (const m of answer.methods as Record<string, unknown>[]) {
    const label = clean(m?.label, 80);
    if (!label || !quoted(m.evidence) || !METHOD_KINDS.includes(m.kind as FulfillmentMethod["kind"]) || methods.some(x => same(x.label, label))) continue;
    let feeMode = FEE_MODES.includes(m.feeMode as FulfillmentMethod["feeMode"]) ? m.feeMode as FulfillmentMethod["feeMode"] : "none";
    const zones: FulfillmentMethod["zones"] = [];
    for (const z of Array.isArray(m.zones) ? m.zones as Record<string, unknown>[] : []) {
      const zoneLabel = clean(z?.label, 80), amount = fee(z?.fee);
      if (!zoneLabel || amount === null || zones.some(x => same(x.label, zoneLabel))) continue;
      zones.push({ id: randomUUID(), label: zoneLabel, fee: amount, eta: null, isFallback: z.isFallback === true && !zones.some(x => x.isFallback) });
    }
    const flatFee = fee(m.flatFee);
    if (feeMode === "zone" && !zones.length) feeMode = "none";
    if (feeMode === "flat" && flatFee === null) feeMode = "none";
    const asks = [...new Set(Array.isArray(m.asks) ? (m.asks as string[]).filter(k => (DELIVERY_FIELDS as readonly string[]).includes(k)) : [])] as FulfillmentMethod["customerFields"][number]["key"][];
    const freeAbove = fee(m.freeAbove);
    const named = Array.isArray(m.payments) ? (m.payments as unknown[]).filter((v): v is string => typeof v === "string") : [];
    // A method whose payments are not stated accepts all the payments found; the owner narrows it in the editor.
    const paymentIds = (named.length ? payments.filter(p => named.some(n => same(n, p.label))) : payments).map(p => p.id);
    methods.push({ id: randomUUID(), kind: m.kind as FulfillmentMethod["kind"], label, isActive: true, feeMode,
      flatFee: feeMode === "flat" ? flatFee : null, freeAbove: freeAbove && freeAbove > 0 ? freeAbove : null, eta: clean(m.eta, 120), notes: null,
      customerFields: asks.map(key => ({ key, required: true })), zones: feeMode === "zone" ? zones : [], paymentIds });
  }

  const sources: KnowledgeSource[] = [];
  for (const s of answer.sources as Record<string, unknown>[]) {
    const index = s?.index;
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= entries.length) continue;
    const entry = entries[index as number];
    if (sources.some(x => x.id === entry.id) || typeof s.evidence !== "string" || !s.evidence.trim() || !(entry.body.includes(s.evidence) || entry.title.includes(s.evidence))) continue;
    sources.push({ id: entry.id, title: entry.title, stamp: entry.updated_at, evidence: s.evidence.trim().slice(0, 300) });
  }
  const config = { methods, payments };
  if (fulfillmentConfigError(config)) throw new ProposalUnavailable();
  return { config, sources };
}

export async function proposeFulfillmentFromKnowledge(businessId: string): Promise<FulfillmentProposal> {
  const { data, error } = await createServiceSupabase().from("knowledge_entries").select("id,title,body,intent_key,updated_at")
    .eq("business_id", businessId).eq("is_active", true).limit(200);
  if (error) throw new Error("Njohuritë nuk u lexuan. Provo përsëri.");
  const entries = (data ?? []).filter(entry => entry.intent_key !== "service") as Entry[];
  if (!entries.length) return { config: { methods: [], payments: [] }, sources: [] };
  if (!process.env.OPENAI_API_KEY?.trim()) throw new ProposalUnavailable();
  let raw: unknown;
  try {
    const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 45000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 4000, instructions: FULFILLMENT_FROM_KNOWLEDGE_PROMPT(),
      input: JSON.stringify({ entries: entries.map((entry, index) => ({ index, title: entry.title.slice(0, 500), body: entry.body.slice(0, 3000) })) }),
      text: { format: { type: "json_schema", name: "fulfillment_from_knowledge", strict: true, schema } },
    }));
    raw = JSON.parse(response.output_text);
  } catch { throw new ProposalUnavailable(); }
  return readProposal(raw, entries);
}
