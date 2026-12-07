import { z } from "zod";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { attentionFingerprint, noticeCandidates, readAttentionEvidence } from "@/lib/business-assistant/attention";
import { applyOwnerFeedback, type AttentionItem, type FeedbackRow } from "@/lib/business-assistant/attention-model";
import { composeSuggestedAction } from "@/lib/conversations/reply-suggestion";
import { businessView, MAX_BUSINESS_CHARS, readUnderstanding } from "@/lib/business-assistant/attention-understanding";
import { ORDER_STATUSES, orderFacts } from "@/lib/orders/status";
import { planReadings } from "@/lib/business-assistant/attention-auto-reading";
import { sameShownContext, shownContextVersion, type BusinessSources } from "@/lib/orchestration/business-context";
import { FORM_KINDS, type FormKind } from "@/lib/conversations/form-prefill";
import { currentWorld, emptyWorld } from "../host/world";
import type { Adapter } from "./types";

const rows = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));
const detectSetup = z.object({ business: z.string().uuid(), user: z.string().uuid(), at: z.string().datetime(), tables: rows,
  modules: z.array(z.string()).default(["leads", "inbox", "orders"]) }).strict();
/**
 * Phase 2 understanding of one flagged conversation: the owner's next action read by the production reading
 * (composeSuggestedAction) from the conversation lines, the forms it offers and its business context. The draft reply
 * is the customer Agent's own turn, measured by the customer subsystem, so it is not run here.
 */
const recommendSetup = z.object({ kind: z.literal("recommend"),
  conversation: z.array(z.object({ from: z.enum(["klienti", "biznesi", "agjenti"]), text: z.string().min(1) }).strict()).min(1),
  allowed: z.array(z.enum(FORM_KINDS as [FormKind, ...FormKind[]])),
  business: z.record(z.string(), z.unknown()).default({}), thisConversation: z.record(z.string(), z.unknown()).default({}) }).strict();
/**
 * Phase 2A ("Kupto rastin"): the five-outcome understanding through readUnderstanding, the reading the service runs,
 * with the steps the server would offer. Links are not part of what is measured, so every step points nowhere.
 */
const ORDER_STATUS_KEYS = Object.keys(ORDER_STATUSES) as [keyof typeof ORDER_STATUSES, ...(keyof typeof ORDER_STATUSES)[]];
const understandSetup = z.object({ kind: z.literal("understand"),
  item: z.enum(["waiting_lead", "unanswered_customer", "stalled_order"]),
  conversation: z.array(z.object({ from: z.enum(["klienti", "biznesi", "agjenti"]), text: z.string().min(1) }).strict()).min(1),
  offered: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) }).strict()).min(1),
  /** What the business told its Agent, in the shape the service builds it from (businessView). */
  business: z.object({ instructions: z.string().optional(), communication: z.unknown().optional(), profile: z.unknown().optional(),
    businessProcess: z.unknown().optional(),
    knowledge: z.array(z.object({ id: z.string().min(1), title: z.string().min(1), body: z.string() }).strict()).optional(),
    products: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) }).catchall(z.unknown())).optional(),
    services: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) }).catchall(z.unknown())).optional(),
    liveFacts: z.array(z.object({ knowledgeId: z.string(), status: z.string(), value: z.string().nullable(), sourceDate: z.string().nullable() }).strict()).optional(),
  }).strict(),
  thisConversation: z.record(z.string(), z.unknown()).default({}),
  /** The conversation's orders as Agjenti stores them; the adapter gives them as the service does (orderFacts). */
  orders: z.array(z.object({ id: z.string().min(1), orderNumber: z.number().int(), status: z.enum(ORDER_STATUS_KEYS),
    items: z.array(z.object({ name: z.string(), quantity: z.number() }).catchall(z.unknown())), createdAt: z.string(), updatedAt: z.string(),
    sent: z.boolean().optional(), removedFromWebsite: z.boolean().optional(),
    websiteStatus: z.object({ key: z.string(), label: z.string(), at: z.string() }).strict().nullable().optional(),
    shipment: z.object({ courier: z.string(), status: z.string().nullable(), statusAt: z.string().nullable() }).strict().nullable().optional(),
  }).strict()).default([]),
  /** For a stalled_order item: the id of the flagged order among `orders` (absent: it could not be read). */
  flagged: z.string().optional(),
  /** The moment the case is read at, so days since a change are the same on every run. */
  now: z.string().default("2026-12-07T10:00:00Z") }).strict();
/**
 * Phase 2B: which flagged items the server would read by itself now (planReadings), from the same tables the detectors
 * read plus owners' choices, earlier readings and the day's count. Deterministic: no model is called.
 */
const planSetup = detectSetup.extend({ kind: z.literal("plan"),
  autoKinds: z.array(z.enum(["waiting_lead", "unanswered_customer", "stalled_order"])) }).strict();
/**
 * Phase 2B freshness: whether an automatic reading made with the business context `before` may still be shown once it
 * is `after` (shownContextVersion when stored, sameShownContext when shown), for the records the reading was shown.
 * Deterministic: no model, no database. The conversation's own facts (orders, contact, offered steps) are a separate
 * hash in caseState, covered by the unit tests, since they need the conversation read.
 */
const record = z.object({ id: z.string().min(1) }).catchall(z.unknown());
const businessState = z.object({ instructions: z.string().default(""), communication: z.unknown().optional(),
  profile: z.record(z.string(), z.unknown()).default({}), businessProcess: z.unknown().optional(),
  products: z.array(record).default([]), services: z.array(record).default([]), knowledge: z.array(record).default([]),
  liveFacts: z.array(z.object({ knowledgeId: z.string() }).catchall(z.unknown())).default([]) }).strict();
const freshnessSetup = z.object({ kind: z.literal("freshness"), shown: z.array(z.string().min(3)), before: businessState, after: businessState }).strict();
const setup = z.union([detectSetup, recommendSetup, understandSetup, planSetup, freshnessSetup]);
const input = z.object({ hours: z.number().default(0), checkpoint: z.boolean().default(true), add: rows.optional(),
  choice: z.object({ id: z.string(), state: z.enum(["dismissed","snoozed","resolved"]) }).optional() }).strict();

type Recommend = z.output<typeof recommendSetup>;
function recommendSession(seed: Recommend) {
  return { async turn() {
    const lines = seed.conversation.map(line => `${line.from}: ${line.text}`);
    const customerMessages = seed.conversation.filter(line => line.from === "klienti").map(line => line.text);
    const action = await composeSuggestedAction({ lines, customerMessages, allowed: seed.allowed, deadline: Date.now() + 60_000,
      business: seed.business, thisConversation: seed.thisConversation });
    return { output: { action, kind: action?.kind ?? null }, text: JSON.stringify({ action }) };
  } };
}

type Plan = z.output<typeof planSetup>;
function planSession(seed: Plan) {
  return { async turn(turn: z.output<typeof input>) {
    const world = currentWorld();
    for (const [table, added] of Object.entries(turn.add ?? {})) (world.tables[table] ??= []).push(...structuredClone(added));
    const now = Date.parse(seed.at) + turn.hours * 3_600_000;
    const plan = await planReadings(createServiceSupabase(), { id: seed.business, slug: "pilot", kinds: seed.autoKinds }, now);
    return { output: { chosen: plan.chosen.map(c => c.item.id), basedOn: plan.chosen.map(c => c.basedOn), readToday: plan.readToday,
      reads: world.reads.filter(read => read.kind === "table").map(read => read.name),
      unsupported: world.reads.flatMap(read => read.unsupported ? [read.unsupported] : []) } };
  } };
}

type Freshness = z.output<typeof freshnessSetup>;
/** The business sources the service reads, built from a scenario's state (only the parts the context uses). */
function sourcesOf(state: z.output<typeof businessState>) {
  const read = (records: unknown[]) => ({ status: "complete", total: records.length, records });
  return { agent: { instructions: state.instructions, communication: state.communication }, process: state.businessProcess ?? null,
    grounding: { products: read(state.products), services: read(state.services), knowledge: read(state.knowledge) },
    business: { name: "Dyqani", timezone: "Europe/Tirane", public_profile: state.profile }, pins: [], profileMemory: undefined } as unknown as BusinessSources;
}
function freshnessSession(seed: Freshness) {
  return { async turn() {
    const stored = shownContextVersion(sourcesOf(seed.before), seed.shown, seed.before.liveFacts as { knowledgeId: string }[]);
    const after = sourcesOf(seed.after), live = seed.after.liveFacts as { knowledgeId: string }[];
    const now = shownContextVersion(after, Object.keys(stored.records), live);
    return { output: { fresh: sameShownContext(stored, after, live),
      changed: [...(now.fixed === stored.fixed ? [] : ["fixed"]), ...Object.keys(stored.records).filter(ref => now.records[ref] !== stored.records[ref])] } };
  } };
}

type Understand = z.output<typeof understandSetup>;
function understandSession(seed: Understand) {
  return { async turn() {
    // As the service: each order with what its status proves, the flagged one as the item, every order citable.
    const now = Date.parse(seed.now);
    const flagged = seed.orders.find(order => order.id === seed.flagged);
    const orders = seed.orders.map(order => orderFacts(order, now));
    const item = { kind: seed.item, ...(seed.item === "stalled_order" ? { order: flagged ? orderFacts(flagged, now) : null } : {}) };
    const result = await readUnderstanding({ item, conversation: seed.conversation.map(line => `${line.from}: ${line.text}`),
      customer: seed.conversation.flatMap((line, index) => line.from === "klienti" ? [{ at: index + 1, text: line.text }] : []),
      offered: seed.offered.map(step => ({ ...step, href: "", module: "" })), business: businessView(seed.business, MAX_BUSINESS_CHARS),
      thisConversation: { ...seed.thisConversation, ...(seed.orders.length ? { orders } : {}) },
      records: seed.orders.map(order => ({ ref: `order:${order.id}`, kind: "order" as const, title: `Porosia #${order.orderNumber}` })), timeoutMs: 60_000 });
    const understanding = result.ok ? result.value : { outcome: "failed" as const, failure: result.reason };
    const output = { outcome: understanding.outcome, action: understanding.outcome === "action_recommended" ? understanding.action.id : null,
      failure: understanding.outcome === "failed" ? understanding.failure : null,
      basis: understanding.outcome === "failed" ? [] : understanding.basis.map(source => source.ref),
      waitingOn: understanding.outcome === "failed" ? null : understanding.waitingOn ?? null,
      evidence: understanding.outcome === "failed" ? null : understanding.evidence,
      evidenceMessage: understanding.outcome === "failed" ? null : understanding.evidenceMessage ?? null,
      evidenceShows: understanding.outcome === "failed" ? null : understanding.evidenceShows ?? null };
    return { output, text: JSON.stringify(understanding) };
  } };
}

export const attentionAdapter: Adapter<z.output<typeof setup>,z.output<typeof input>> = {
  subsystem: "attention", dimensions: ADAPTER_DIMENSIONS.attention, setup, input,
  entry: ["src/lib/business-assistant/attention.ts#readAttentionEvidence", "src/lib/business-assistant/attention.ts#noticeCandidates",
    "src/lib/business-assistant/attention-model.ts#applyOwnerFeedback", "src/lib/conversations/reply-suggestion.ts#composeSuggestedAction",
    "src/lib/business-assistant/attention-understanding.ts#readUnderstanding", "src/lib/business-assistant/attention-auto-reading.ts#planReadings",
    "src/lib/orchestration/business-context.ts#sameShownContext"],
  world(seed) {
    if ("kind" in seed && seed.kind !== "plan") return emptyWorld();
    const world = emptyWorld();
    world.tables = structuredClone(seed.tables);
    world.rpcs.business_module_allowed = world.rpcs.current_user_module_allowed = args => seed.modules.includes(String(args?.p_module)) && args?.p_business === seed.business;
    return world;
  },
  start(seed) {
    if ("kind" in seed) return seed.kind === "plan" ? planSession(seed) : seed.kind === "understand" ? understandSession(seed)
      : seed.kind === "freshness" ? freshnessSession(seed) : recommendSession(seed);
    let previous: AttentionItem[] = [];
    let lastShown: AttentionItem[] = [];
    const feedback: FeedbackRow[] = [];
    return { async turn(turn) {
      const world = currentWorld();
      const now = Date.parse(seed.at) + turn.hours * 3_600_000;
      for (const [table, added] of Object.entries(turn.add ?? {})) (world.tables[table] ??= []).push(...structuredClone(added));
      if (turn.choice) {
        const prior = lastShown.find(item => item.id === turn.choice!.id);
        if (!prior) throw Error("attention_fixture_choice_requires_observed_item");
        feedback.push({ source_id: prior.id, fingerprint: attentionFingerprint(prior), state: turn.choice.state,
          created_at: new Date(now).toISOString(), snoozed_until: turn.choice.state === "snoozed" ? new Date(now + 24 * 3_600_000).toISOString() : null });
      }
      const evidence = await readAttentionEvidence(createServiceSupabase(), { businessId: seed.business, userId: seed.user, slug: "pilot", now });
      if (evidence.unavailable.length) throw Error("attention_evidence_unavailable");
      const items = applyOwnerFeedback(evidence.items, feedback, attentionFingerprint, now);
      const monitored = await readAttentionEvidence(createServiceSupabase(), { businessId: seed.business, userId: seed.user, slug: "pilot", now, previous });
      if (monitored.unavailable.length) throw Error("attention_monitor_evidence_unavailable");
      const candidates = noticeCandidates(monitored.items, previous, feedback, now);
      const unchanged = evidence.items.filter(item => previous.some(prior => prior.id === item.id && attentionFingerprint(prior) === attentionFingerprint(item))).map(item => item.id);
      lastShown = evidence.items;
      if (turn.checkpoint) previous = [...monitored.items, ...previous.filter(p => monitored.retain.includes(p.id) && !monitored.items.some(i => i.id === p.id))];
      return { output: { items, ids: items.map(item => item.id), candidates, unchanged, counts: evidence.counts,
        retained: monitored.retain, resolved: monitored.resolved, reads: world.reads.filter(read => read.kind === "table").map(read => read.name) } };
    } };
  },
};
