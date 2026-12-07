import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withModelBudget } from "@/lib/ai/budget";
import { effectiveModel } from "@/lib/ai/model-choice";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { loadConversationContext } from "@/lib/conversations/context";
import { transcript, type TranscriptRow } from "@/lib/conversations/transcript";
import { liveFactsFor } from "@/lib/knowledge/live-facts";
import { waitingInConversation } from "@/lib/knowledge/requests";
import { businessSourcesVersion, rankBusinessContext, readBusinessSources, shownContextVersion, type ShownContextVersion } from "@/lib/orchestration/business-context";
import { orderFacts } from "@/lib/orders/status";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { attentionFingerprint } from "./attention";
import type { authorizeAttentionSource } from "./attention-subjects";
import { BriefingError } from "./briefing";
import {
  businessView, MAX_BUSINESS_CHARS, offeredActions, readUnderstanding, understandingPrompt, UNDERSTANDING_CONTRACT,
  type BusinessSource, type Failure, type OfferedAction, type Understanding,
} from "./attention-understanding";

/**
 * "Kupto rastin": run once when the owner asks, for one attention item, only where the business has it switched on
 * (businesses.attention_understanding, off by default). The reading is given what the customer agent is given for the
 * same conversation (src/lib/orchestration/business-context.ts): the Agent's instructions and communication policy,
 * the profile, the process, the knowledge (with its stored live values), products and services ranked for the
 * customer's latest lines, plus the conversation's orders, bookings, processes, open questions and the customer's
 * contact as the Inbox shows it.
 * A reading is reused only for the same person, item, newest message, contract, prompt, model and context: the
 * conversation facts, the steps this person may open, and every business record the context is chosen from (a change
 * to instructions, knowledge, catalog, profile or process reads it again). READING_TTL_HOURS is a second limit only.
 * A failure is stored for measurement but never reused, and never changes the attention item itself. Every model
 * request (the ranking and the reading) runs inside the business's daily budget and is refused when the budget cannot
 * be checked.
 */
export const BUDGET_SCOPE = "attention.understand";
/** 0.20 USD a day per business by default; a business override lives in ai_budget_overrides. */
export const DEFAULT_DAILY_MICRO_USD = 200_000;
const TIMEOUT_MS = 30_000;
/** A second limit: everything a reading depends on is in its key, but nothing is kept longer than this. */
export const READING_TTL_HOURS = 24;

/** origin: who asked for the reading: the owner ("Kupto rastin") or the server before the owner opened the item (2B). */
/** `id` is the stored reading the owner sees, for their feedback on it (record_reading_feedback). */
export type UnderstandingResult = { id: string; understanding: Understanding; basedOn: string | null; reused: boolean; createdAt: string; origin: Origin };
export type Origin = "owner" | "automatic";

const KINDS = { lead: "waiting_lead", unanswered: "unanswered_customer", order: "stalled_order" } as const;
export const READING_CHOICES = ["followed", "useful", "not_useful", "incorrect"] as const;
export type ReadingChoice = typeof READING_CHOICES[number];

/**
 * Whether the owner's feedback on readings can be stored here: false until the measurement migration
 * (20261209130000_attention_reading_value.sql) is applied, so the panel offers no button that could only fail.
 * A "yes" is kept for ten minutes, a "no" for one, per server process.
 */
let feedbackChecked: { at: number; available: boolean } | null = null;
export async function readingFeedbackAvailable(now = Date.now()) {
  if (feedbackChecked && now - feedbackChecked.at < (feedbackChecked.available ? 600_000 : 60_000)) return feedbackChecked.available;
  const probe = await createServiceSupabase().from("business_attention_reading_feedback").select("id", { head: true }).limit(1);
  // Only a missing table means "not installed"; another error is not cached and reads as unavailable this once.
  if (probe.error && !["42P01", "PGRST205"].includes(probe.error.code ?? "")) return false;
  feedbackChecked = { at: now, available: !probe.error };
  return feedbackChecked.available;
}

/** The owner's feedback on one reading of one item they may see; the database checks membership, item and module. */
export async function recordReadingFeedback(access: AttentionAccess, sourceId: string, readingId: string, choice: ReadingChoice) {
  const recorded = await createServiceSupabase().rpc("record_reading_feedback",
    { p_business: access.businessId, p_user: access.userId, p_reading: readingId, p_source: sourceId, p_choice: choice });
  if (recorded.error) throw new BriefingError(["PGRST202", "42883"].includes(recorded.error.code ?? "") ? 404 : 503);
  if (recorded.data !== true) throw new BriefingError(403);
}

/** The detector kind of an item id ("lead:…", "unanswered:…", "order:…"). */
export const sourceKind = (sourceId: string) => KINDS[sourceId.split(":")[0].toLowerCase() as keyof typeof KINDS];
/** The fingerprint an item's readings are stored under: the detector's object, never its displayed words. */
export const sourceFingerprint = (sourceId: string) =>
  attentionFingerprint({ kind: KINDS[sourceId.split(":")[0].toLowerCase() as keyof typeof KINDS], id: sourceId, title: "", detail: "" });
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export type AttentionAccess = Awaited<ReturnType<typeof authorizeAttentionSource>>;

/** `access` is authorizeAttentionSource's answer for this slug and item, read by the route before anything else. */
export async function understandAttentionItem(access: AttentionAccess, slug: string, sourceId: string): Promise<UnderstandingResult> {
  const { db, userId, businessId, conversationId } = access;
  const service = createServiceSupabase();
  const switched = await service.from("businesses").select("attention_understanding").eq("id", businessId).maybeSingle();
  if (switched.error) throw new BriefingError(503);
  if (switched.data?.attention_understanding !== true) throw new BriefingError(403);
  const read = await readCase({ db, businessId, slug, sourceId, conversationId, flaggedOrderId: access.source.kind === "order" ? access.source.id : null,
    origin: "owner", userId, allowed: actions => allowedActions(db, businessId, actions), budget: { scope: BUDGET_SCOPE, defaultDailyMicroUsd: DEFAULT_DAILY_MICRO_USD } });
  if ("skipped" in read) throw new BriefingError(503);
  return read;
}

/** Who reads, through which client, which steps they may be offered, and the budget the model calls run inside. */
export type CaseReader = {
  db: SupabaseClient; businessId: string; slug: string; sourceId: string; conversationId: string | null; flaggedOrderId: string | null;
  origin: Origin; userId: string | null;
  allowed: (actions: OfferedAction[]) => Promise<OfferedAction[]>;
  budget: { scope: string; defaultDailyMicroUsd: number };
  /** Automatic readings only: one claim per situation (item, fingerprint, newest message, contract, prompt). */
  claim?: { take: (key: ClaimKey) => Promise<boolean>; finish: (key: ClaimKey, final: boolean) => Promise<void> };
};
export type ClaimKey = { sourceId: string; fingerprint: string; basedOn: string; contract: string; promptHash: string };
/** A failure another attempt cannot change: the situation is not read again until it changes. */
const FINAL_FAILURES = new Set<Failure>(["invalid", "invalid_reading", "budget_unpriced", "no_conversation", "no_customer_message", "unconfigured"]);

/**
 * One reading of one flagged situation, shared by the owner's request and the server's automatic reading: the same
 * context, contract, validation and storage. An automatic reading without a newest message to key it is not made.
 */
export async function readCase(reader: CaseReader): Promise<UnderstandingResult | { skipped: "claimed" | "no_message" }> {
  const { db, businessId, slug, sourceId, conversationId, userId, origin } = reader;
  // The id was accepted by authorizeAttentionSource or produced by a detector, so its prefix is one of the three detectors.
  const service = createServiceSupabase();
  const started = Date.now();
  const instructions = understandingPrompt();
  const promptHash = hash(instructions);
  const kind = KINDS[sourceId.split(":")[0].toLowerCase() as keyof typeof KINDS];
  const fingerprint = sourceFingerprint(sourceId);
  const capability = origin === "automatic" ? "assistant.attention_auto_reading" : "assistant.attention_understanding";
  const record = (point: string, reason?: string) => recordCapabilityEvents([{ businessId, capability,
    point, ...(reason ? { reason } : {}), mode: "live", ...(conversationId ? { conversationId } : {}), durationMs: Date.now() - started }]);
  const finish = async (understanding: Understanding, basedOn: string | null): Promise<UnderstandingResult> => {
    const stored = await service.from("business_attention_understandings").insert(row(understanding, basedOn)).select("id,created_at").single();
    if (stored.error) throw new BriefingError(503);
    await record(understanding.outcome, understanding.outcome === "failed" ? understanding.failure : understanding.outcome === "action_recommended" ? understanding.action.id.split(":")[0] : undefined);
    if (claimed) await reader.claim!.finish(claimed, understanding.outcome !== "failed" || FINAL_FAILURES.has(understanding.failure));
    return { id: stored.data.id, understanding, basedOn, reused: false, createdAt: stored.data.created_at, origin };
  };
  let contextHash: string | null = null;
  // What the reading was shown, for the display's freshness check (automatic readings; set once the context is built).
  let scope: ContextScope | null = null;
  let claimed: ClaimKey | null = null;
  const row = (u: Understanding, basedOn: string | null) => ({
    // origin is written only by the automatic reading: an owner's row takes the column's default, and is stored the same
    // way where the 2B migration is not applied yet.
    business_id: businessId, user_id: userId, ...(origin === "automatic" ? { origin, context_scope: scope } : {}), source_id: sourceId, fingerprint, conversation_id: conversationId, based_on: basedOn,
    contract: UNDERSTANDING_CONTRACT, prompt_hash: promptHash, context_hash: contextHash, outcome: u.outcome,
    action_id: u.outcome === "action_recommended" ? u.action.id : null,
    action_label: u.outcome === "action_recommended" ? u.action.label : null,
    action_href: u.outcome === "action_recommended" ? u.action.href : null,
    reason: u.outcome === "failed" ? null : u.reason,
    evidence: u.outcome === "failed" ? null : u.evidence,
    need: u.outcome === "unsupported_action" ? u.need : null,
    missing: u.outcome === "insufficient_evidence" ? u.missing : null,
    failure: u.outcome === "failed" ? u.failure : null,
    basis: u.outcome === "failed" ? [] : u.basis,
  });
  const failed = (failure: Failure, basedOn: string | null = null) => finish({ outcome: "failed", failure }, basedOn);

  if (!conversationId) return failed("no_conversation");
  const messages = await db.from("messages").select("id,source,body,customer_deleted_at,created_at")
    .eq("business_id", businessId).eq("conversation_id", conversationId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (messages.error) throw new BriefingError(503);
  const chat = transcript(((messages.data ?? []) as TranscriptRow[]).reverse());
  if (reader.claim) {
    if (!chat.basedOn) return { skipped: "no_message" };
    const key: ClaimKey = { sourceId, fingerprint, basedOn: chat.basedOn, contract: UNDERSTANDING_CONTRACT, promptHash };
    if (!await reader.claim.take(key)) return { skipped: "claimed" };
    claimed = key;
  }
  if (!chat.customerMessages.length) return failed("no_customer_message", chat.basedOn);

  const state = await caseState({ db, businessId, slug, conversationId, kind, flaggedOrderId: reader.flaggedOrderId, allowed: reader.allowed });
  if (!state) return failed("unavailable", chat.basedOn);
  const { sources, liveFacts, thisConversation, item, offered, orderSources } = state;
  contextHash = state.contextHash;
  if (userId) {
    const previous = await reused(service, { businessId, userId, sourceId, fingerprint, basedOn: chat.basedOn, promptHash, contextHash });
    if (previous) {
      await record("reused", previous.origin === "automatic" ? "automatic" : undefined);
      return previous;
    }
  }

  const answer = await withModelBudget({ businessId, ...reader.budget }, async () => {
    const deadline = Date.now() + TIMEOUT_MS;
    // Ranked as the customer agent ranks: by meaning, which may itself ask a model, so inside the budget.
    const business = await rankBusinessContext(sources, chat.customerMessages.slice(-3).join("\n"), deadline - 20_000);
    const view = businessView({ instructions: business.instructions, communication: business.communication, profile: business.profile,
      businessProcess: business.businessProcess, knowledge: business.sources.knowledge.records, products: business.sources.products.records,
      services: business.sources.services.records, liveFacts }, MAX_BUSINESS_CHARS);
    scope = { conversation: state.conversationHash, ...shownContextVersion(sources, view.sources.map(source => source.ref), liveFacts) };
    return readUnderstanding({
      item, conversation: chat.lines, customer: chat.customer, offered, business: view, businessId, records: orderSources,
      timeoutMs: Math.max(5_000, deadline - Date.now()), thisConversation,
    });
  });
  if (!answer.ok) return failed(answer.reason, chat.basedOn);
  return finish(answer.value, chat.basedOn);
}

/**
 * What a reading rests on, besides the conversation's lines, read without any model: the conversation's facts, the
 * steps offered, the business sources and their stored live values, the model. contextHash covers all of it (an
 * owner's reading is reused only while it is equal); conversationHash covers the conversation side alone, which
 * the display of an automatic reading compares together with the business context it was shown
 * (shownContextVersion). Null when a read failed.
 */
export async function caseState(input: { db: AttentionAccess["db"]; businessId: string; slug: string; conversationId: string; kind: string;
  flaggedOrderId: string | null; allowed: (actions: OfferedAction[]) => Promise<OfferedAction[]> }) {
  const { db, businessId, slug, conversationId, kind } = input;
  const [context, waiting] = await Promise.all([
    loadConversationContext(db, businessId, conversationId),
    waitingInConversation(businessId, conversationId).catch(() => null),
  ]);
  if (!context || !waiting) return null;
  const offered = await input.allowed(offeredActions({ slug, conversationId, context, openQuestions: waiting }));
  const modules = await runtimeModules(businessId);
  const sources = await readBusinessSources(db, businessId, { modules }).catch(() => null);
  if (!sources) return null;
  // Stored values only: refreshing a live source is the customer agent's work, not the owner's reading.
  const liveFacts = await liveFactsFor(businessId, sources.grounding.knowledge.records, { refresh: false, deadline: Date.now() + 5_000 }).catch(() => null);
  if (!liveFacts) return null;
  const thisConversation = {
    savedCustomer: context.customer.linked,
    customer: Object.fromEntries(Object.entries(context.contact).flatMap(([field, value]) => value ? [[field, value.value]] : [])),
    collected: context.processes.map(p => ({ name: p.name, status: p.status, fields: p.fields, missing: p.missing })),
    // Each order with what its status proves and every operational fact Agjenti holds; `ref` is what a reading cites.
    orders: context.orders.map(o => orderFacts(o)),
    bookings: context.bookings.map(b => ({ service: b.service, startsAt: b.startsAt, status: b.statusLabel })),
    openQuestions: waiting.map(q => q.question),
  };
  // The flagged order, when the item is one: the reading answers for it, not for the conversation around it.
  const flagged = kind === "stalled_order" ? context.orders.find(o => o.id === input.flaggedOrderId) ?? null : null;
  const orderSources: BusinessSource[] = context.orders.map(o => ({ ref: `order:${o.id}`, kind: "order", title: `Porosia #${o.orderNumber}` }));
  const item = { kind, ...(kind === "stalled_order" ? { order: flagged ? orderFacts(flagged) : null } : {}) };
  const model = await effectiveModel(businessId, "assistant").catch(() => null);
  const conversationHash = hash(JSON.stringify({ model, agent: context.conversation.status, item, thisConversation, offered }));
  // Everything this person's reading depends on that changes without a new message.
  const contextHash = hash(JSON.stringify({ model, agent: context.conversation.status, item, thisConversation, offered,
    business: businessSourcesVersion(sources), liveFacts: liveFacts.map(f => [f.knowledgeId, f.status, f.value, f.sourceDate]) }));
  return { sources, liveFacts, thisConversation, item, offered, orderSources, contextHash, conversationHash };
}

/** What an automatic reading was shown: the conversation side, and the business context it was given. */
export type ContextScope = { conversation: string } & ShownContextVersion;

/** Only the steps this owner may open: a module the role cannot use is not offered. Automatic readings ask what the
 * business may open (business_module_allowed); a viewer then sees one only when they may open its step. */
export const businessAllowedActions = (db: AttentionAccess["db"], businessId: string, actions: OfferedAction[]) => allowedActions(db, businessId, actions, "business_module_allowed");
async function allowedActions(db: AttentionAccess["db"], businessId: string, actions: OfferedAction[], rpc = "current_user_module_allowed") {
  const modules = [...new Set(actions.map(a => a.module))];
  const allowed = new Set<string>();
  for (const name of modules) {
    const check = await db.rpc(rpc, { p_business: businessId, p_module: name });
    if (check.error) throw new BriefingError(503);
    if (check.data === true) allowed.add(name);
  }
  return actions.filter(a => allowed.has(a.module));
}

type StoredRow = { id: string; outcome: Understanding["outcome"]; action_id: string | null; action_label: string | null; action_href: string | null;
  reason: string | null; evidence: string | null; need: string | null; missing: string | null; basis: BusinessSource[] | null; based_on: string | null; created_at: string;
};

/**
 * The stored reading of this person, or the business's automatic one, for the same item, newest message, contract,
 * prompt and context, younger than READING_TTL_HOURS; never a failure. Never another person's: their reading was
 * written from what they may see. An automatic reading with the same context hash was offered exactly the steps this
 * person is offered (the steps are part of the hash), so it shows them nothing beyond what they may open.
 */
async function reused(service: ReturnType<typeof createServiceSupabase>, key: { businessId: string; userId: string; sourceId: string; fingerprint: string;
  basedOn: string | null; promptHash: string; contextHash: string }): Promise<UnderstandingResult | null> {
  // An automatic reading is the business's row without a person (user_id is null only for those, by constraint). Both
  // lookups read only columns that exist before the 2B migration, so 2A keeps working whether or not it is applied.
  for (const [origin, person] of [["owner", key.userId], ["automatic", null]] as const) {
    let query = service.from("business_attention_understandings")
      .select("id,outcome,action_id,action_label,action_href,reason,evidence,need,missing,basis,based_on,created_at")
      .eq("business_id", key.businessId).eq("source_id", key.sourceId).eq("fingerprint", key.fingerprint)
      .eq("contract", UNDERSTANDING_CONTRACT).eq("prompt_hash", key.promptHash).eq("context_hash", key.contextHash).neq("outcome", "failed")
      .gte("created_at", new Date(Date.now() - READING_TTL_HOURS * 3_600_000).toISOString());
    query = person ? query.eq("user_id", person) : query.is("user_id", null);
    query = key.basedOn ? query.eq("based_on", key.basedOn) : query.is("based_on", null);
    const found = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (found.error) throw new BriefingError(503);
    const stored = found.data as StoredRow | null;
    const understanding = stored ? fromRow(stored) : null;
    if (stored && understanding) return { id: stored.id, understanding, basedOn: stored.based_on, reused: true, createdAt: stored.created_at, origin };
  }
  return null;
}

export function fromRow(row: StoredRow): Understanding | null {
  const reason = row.reason ?? "", basis = Array.isArray(row.basis) ? row.basis : [];
  switch (row.outcome) {
    case "action_recommended":
      // Contract 4: a step may rest on a cited order fact instead of the customer's words.
      return row.action_id && row.action_label && row.action_href && (row.evidence || basis.some(source => source.kind === "order"))
        ? { outcome: "action_recommended", action: { id: row.action_id, label: row.action_label, href: row.action_href, module: "" }, reason, evidence: row.evidence, basis } : null;
    // Contract 3: "nothing to do" may rest on an order fact alone, without a quote (checkUnderstanding required one or the other).
    case "no_action_needed": return row.evidence || basis.some(source => source.kind === "order") ? { outcome: "no_action_needed", reason, evidence: row.evidence, basis } : null;
    case "insufficient_evidence": return row.missing ? { outcome: "insufficient_evidence", reason, missing: row.missing, evidence: row.evidence, basis } : null;
    case "unsupported_action": return row.need && row.evidence ? { outcome: "unsupported_action", reason, need: row.need, evidence: row.evidence, basis } : null;
    default: return null;
  }
}
