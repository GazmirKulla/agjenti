import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createServiceSupabase } from "@/lib/supabase/service";
import { structured } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import { DELIVERY_FIELDS, FEE_MODES, fulfillmentConfigError, METHOD_KINDS, PAYMENT_KINDS, type FulfillmentConfig, type FulfillmentMethod, type PaymentMethod } from "./model";

/**
 * Porositë → Cilësimet → Dorëzimi dhe pagesa → «Plotëso nga njohuritë»: the delivery and payment the business's active knowledge
 * describes, read by meaning, as a draft the owner reviews before saving. Only what an entry states, with a quote the
 * server finds in that entry, is kept. Reads only; nothing is saved here.
 */
export const FULFILLMENT_FROM_KNOWLEDGE_PROMPT = () => prompt("burimet/dorezimi-nga-njohurite");
export class ProposalUnavailable extends Error {}

export type KnowledgeSource = { id: string; title: string; stamp: string; evidence: string };
export type FulfillmentProposal = { config: FulfillmentConfig; sources: KnowledgeSource[] };
type Entry = { id: string; title: string; body: string; updated_at: string };

/** The shape the model is asked to fill; `readProposal` then keeps only what an entry states. */
const evidence = z.string();
const schema = z.object({
  methods: z.array(z.object({
    // A fee by destination needs the business's city and is set by the owner; the knowledge proposes named zones.
    kind: z.enum(METHOD_KINDS), label: z.string(), feeMode: z.enum(["none", "flat", "zone"]),
    flatFee: z.number().nullable(), freeAbove: z.number().nullable(), eta: z.string().nullable(),
    zones: z.array(z.object({ label: z.string(), fee: z.number(), isFallback: z.boolean() })),
    asks: z.array(z.enum(DELIVERY_FIELDS)),
    payments: z.array(z.string()), evidence,
  })),
  payments: z.array(z.object({ kind: z.enum(PAYMENT_KINDS), label: z.string(), instructions: z.string().nullable(), evidence })),
  sources: z.array(z.object({ index: z.number().int(), evidence })),
});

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
    let feeMode: typeof FEE_MODES[number] = FEE_MODES.includes(m.feeMode as typeof FEE_MODES[number]) ? m.feeMode as typeof FEE_MODES[number] : "none";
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
  const answer = await structured({
    role: "utility", name: "fulfillment_from_knowledge", schema, businessId, timeoutMs: 45000, maxOutputTokens: 4000,
    instructions: FULFILLMENT_FROM_KNOWLEDGE_PROMPT(),
    input: JSON.stringify({ entries: entries.map((entry, index) => ({ index, title: entry.title.slice(0, 500), body: entry.body.slice(0, 3000) })) }),
  });
  if (!answer.ok) throw new ProposalUnavailable();
  return readProposal(answer.value, entries);
}
