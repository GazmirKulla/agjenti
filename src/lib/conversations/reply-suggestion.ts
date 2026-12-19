import type { SupabaseClient } from "@supabase/supabase-js";
import { structured } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { processGroundingContext } from "@/lib/orchestration/grounding-context";
import { isolatedCopy, readStoredConversationState } from "@/lib/orchestration/stored-state";
import { emptyState } from "@/lib/workflows/state";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { failureCode, logUnexpected } from "@/lib/tracking/failure";
import { createServiceSupabase } from "@/lib/supabase/service";
import { chatBold } from "@/lib/instagram/bold-text";
import { loadConversationContext, type ConversationContext } from "./context";
import { FORM_KINDS, type FormKind } from "./form-prefill";
import { inboxHistory, type InboxHistoryMessage } from "./inbox-history";
import { processConversationMessage } from "./process-conversation-message";
import { referenceFeatures } from "./reference-features";
import { buildTurnReferences, conversationToken } from "./turn-references";
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { orderFacts } from "@/lib/orders/status";
import { storedSuggestionValid } from "./inline-suggestion";

/**
 * "Sugjerim nga Agjenti" in the Inbox (web and native app): the owner asks for the next message to the customer and,
 * when the conversation calls for one, the next action (one of the forms the owner can open from this conversation).
 * The draft is the Agent's own turn, run isolated on a test copy of this conversation, as Provo Agjentin and Chat Lab
 * run it: same prompt, processes, catalog and knowledge, so the suggestion talks as the Agent does. The question the
 * business's sources do not answer comes from that turn too. The action is read from the whole conversation by a
 * small reading of its own, because the Agent's turn reads only the messages not yet answered: a request made
 * earlier, while the Agent was paused, is never replayed as a command, yet the owner should still see it.
 * Nothing is sent or created; the suggestion is kept only to measure how it was used. The owner edits and sends the message and saves the action through
 * each form's own route. The server checks the action against what this conversation offers and every quote against
 * the customer's own messages.
 */
export type SuggestedAction = { kind: FormKind; reason: string; evidence: string };
export type ReplySuggestion = {
  /** The draft for the customer, catalog slots already rendered; empty when nothing is open. */
  reply: string;
  action: SuggestedAction | null;
  /** A question the business's sources do not answer: the owner answers it. */
  unanswered: { question: string; evidence: string } | null;
  /** What the customer asks or wants now, in one short sentence for the owner; empty when the reading has none. */
  request?: string;
  /** The newest message the suggestion read; a newer one makes it stale. */
  basedOn: string | null;
  /** The stored suggestion (reply_suggestions.id) the composer's use is measured against; null when it was not stored. */
  id?: string | null;
};
export type SuggestionRefusal = "no_customer_message";

const SPEAKERS = { customer: "klienti", staff: "biznesi", agent: "agjenti" } as const;
const BUDGET_MS = 50_000;

/** The forms this conversation offers, as the Inbox shows them. */
export function availableActions(context: Pick<ConversationContext, "forms" | "customer">): FormKind[] {
  return [
    ...(context.forms.order.enabled ? ["order" as const] : []),
    ...(context.forms.booking.enabled && context.forms.booking.services.length ? ["booking" as const] : []),
    ...(!context.customer.linked ? ["customer" as const] : []),
  ];
}

const normalized = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();
/** A quote counts only when it is the customer's own words in one of their messages. */
export function quotedByCustomer(quote: string, customerMessages: string[]) {
  const words = normalized(quote);
  return words.length > 0 && customerMessages.some((message) => normalized(message).includes(words));
}

type ActionInput = { allowed: readonly FormKind[]; customerMessages: string[] };

/**
 * The reading's action, written once with Zod: one this conversation offers, a reason and the customer's own words.
 * Dropped when it does not hold, never repaired.
 */
function actionPart(input: ActionInput) {
  return z.union([z.null(), z.object({
    kind: z.enum(FORM_KINDS as [FormKind, ...FormKind[]]).refine(kind => input.allowed.includes(kind)),
    reason: z.string().refine(v => v.trim().length > 0 && v.length <= 400),
    evidence: z.string().refine(v => v.length <= 400 && quotedByCustomer(v, input.customerMessages)),
  })]);
}
export const actionSchema = modelJsonSchema(z.object({ request: z.string(), action: actionPart({ allowed: FORM_KINDS, customerMessages: [] }) }));
/**
 * What the model is asked for and the port parses: the same shape, without this conversation's checks. Those stay in
 * checkAction, so an action that fails them is dropped (no action) rather than failing the whole suggestion.
 */
const actionShape = z.object({ request: z.string(), action: z.union([z.null(), z.object({
  kind: z.enum(FORM_KINDS as [FormKind, ...FormKind[]]), reason: z.string(), evidence: z.string() })]) });

/** The allowed, quoted action, or null. */
export function checkAction(raw: unknown, input: ActionInput): SuggestedAction | null {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const action = actionPart(input).safeParse(value.action);
  return action.success && action.data ? { kind: action.data.kind, reason: action.data.reason.trim(), evidence: action.data.evidence.trim() } : null;
}

/** What the customer asks now, for the owner: one short sentence, or "" when the reading has none. */
export function checkRequest(raw: unknown): string {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).request : "";
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length <= 300 ? text : "";
}

type ActionReadingInput = Parameters<typeof composeSuggestedAction>[0];

/** The next action, read from the whole conversation. No model call when this conversation offers no form. */
export async function composeSuggestedAction(input: {
  /** "klienti: …", "biznesi: …", "agjenti: …", oldest first. */
  lines: string[]; customerMessages: string[]; allowed: FormKind[]; deadline: number;
  business: Record<string, unknown>; thisConversation: Record<string, unknown>;
  /** The business the usage is attributed to; without it the enclosing attribution (the route's) applies. */
  businessId?: string;
}): Promise<SuggestedAction | null> {
  if (!input.allowed.length) return null;
  const remaining = input.deadline - Date.now();
  if (remaining < 5_000) throw new Error("suggestion_unavailable");
  const reading = await structured({
    role: "customer", name: "owner_suggested_action", schema: actionShape, timeoutMs: remaining, maxOutputTokens: 800,
    businessId: input.businessId, instructions: prompt("agjenti-i-klienteve/veprimi-i-sugjeruar"),
    input: JSON.stringify({ conversation: input.lines.join("\n"), availableActions: input.allowed,
      business: input.business, thisConversation: input.thisConversation }),
  });
  if (!reading.ok) {
    // The codes recorded before the port: no key and an unfinished answer have their own; every other failure is model_failed.
    if (reading.reason === "unconfigured") throw new Error("suggestion_unavailable");
    if (reading.reason === "incomplete") throw new Error("suggestion_incomplete");
    throw new Error("model_" + reading.reason);
  }
  return checkAction(reading.value, { allowed: input.allowed, customerMessages: input.customerMessages });
}

/** The same reading for the owner's suggestion: the next action (only one this conversation offers) and what the customer asks now. */
export async function composeSuggestedReading(input: ActionReadingInput): Promise<{ action: SuggestedAction | null; request: string }> {
  const remaining = input.deadline - Date.now();
  if (remaining < 5_000) throw new Error("suggestion_unavailable");
  const reading = await structured({
    role: "customer", name: "owner_suggested_action", schema: actionShape, timeoutMs: remaining, maxOutputTokens: 800,
    businessId: input.businessId, instructions: prompt("agjenti-i-klienteve/veprimi-i-sugjeruar"),
    input: JSON.stringify({ conversation: input.lines.join("\n"), availableActions: input.allowed,
      business: input.business, thisConversation: input.thisConversation }),
  });
  if (!reading.ok) {
    if (reading.reason === "unconfigured") throw new Error("suggestion_unavailable");
    if (reading.reason === "incomplete") throw new Error("suggestion_incomplete");
    throw new Error("model_" + reading.reason);
  }
  return { action: checkAction(reading.value, { allowed: input.allowed, customerMessages: input.customerMessages }), request: checkRequest(reading.value) };
}

type MessageRow = InboxHistoryMessage & { id: string; created_at: string; customer_deleted_at: string | null; media?: unknown; reply_to?: unknown };

/** A customer message that points at something (a shared post, a photo, a story or message it replies to) even without text. */
const pointsAtSomething = (row: MessageRow) => (Array.isArray(row.media) && row.media.length > 0) || Boolean(row.reply_to);

/** The business answered: a message of the agent or a person that reached the customer (not a campaign). */
const answered = (row: MessageRow) => row.direction === "outbound" && ["agent", "staff"].includes(row.source)
  && ["sent", "delivered", "read"].includes(row.delivery_status ?? "") && row.sent_via !== "campaign" && row.sent_via !== "marketing_preference";

/**
 * What the Agent would write now: its own turn, isolated, on a test copy of this conversation's state, reading the
 * customer's messages since the business last answered with the earlier conversation as its history, as a live turn
 * does. Empty when the business already answered everything.
 */
async function agentDraft(db: SupabaseClient, businessId: string, conversationId: string, channel: string, rows: MessageRow[], deadline: number) {
  const last = rows.findLastIndex(answered);
  // With the business's references switch on, the turn also reads what the customer pointed at, as a live turn does,
  // through the same function; off (the default), only text, as before.
  const service = createServiceSupabase();
  const features = await referenceFeatures(service, businessId);
  const pending = rows.slice(last + 1).filter(row => row.direction === "inbound" && row.source === "customer" && !row.customer_deleted_at
    && (row.body?.trim() || features.context && pointsAtSomething(row)));
  if (!pending.length) return { reply: "", unanswered: null };
  // Never past the newest message this draft answers: nothing said later can leak into it (Shadow reads the same way).
  const references = features.context ? await buildTurnReferences(service, { businessId, conversationId, turnMessageIds: pending.map(row => row.id),
    asOf: pending.at(-1)!.created_at, token: channel === "instagram" ? await conversationToken(service, businessId, conversationId) : null, features,
    scope: "suggestion", deadline: Math.min(deadline - 20_000, Date.now() + 15_000), mode: "test" }).catch(() => null) : null;
  const stored = await db.from("conversation_states").select("collected,revision").eq("conversation_id", conversationId).eq("business_id", businessId).maybeSingle();
  if (stored.error) throw new Error("suggestion_state_unavailable");
  const state = isolatedCopy(stored.data
    ? readStoredConversationState(stored.data.collected ?? {}, { businessId, conversationId, revision: Number(stored.data.revision ?? 0) })
    : emptyState());
  const pendingIds = new Set(pending.map(row => row.id));
  // The live turn's history: the latest messages before these, newest first, as the inbox stores them.
  state.recentMessages = inboxHistory(rows.filter(row => !pendingIds.has(row.id) && !row.customer_deleted_at).reverse(), new Set()).messages;
  const turn = await processConversationMessage({
    mode: "test", businessId, message: pending.flatMap(row => row.body?.trim() ? [row.body.trim()] : []).join("\n"), hasPhoto: false, state, previousResponseId: null,
    ...(references?.turn ? { attachmentContext: references.turn.attachmentContext, referencedProductIds: references.turn.referencedProductIds,
      referenceCandidates: references.turn.candidateInThisTurn,
      groundingHint: references.turn.groundingHint } : {}),
    ...(channel === "instagram" || channel === "whatsapp" ? { channel } : {}),
  });
  // A reply the coordinator wrote without the model is not the Agent's answer: no draft rather than a stock text.
  if (turn.debug.source !== "ai") throw new Error("suggestion_reply_fallback");
  const reply = turn.suspended ? "" : turn.reply.trim();
  return {
    // The chat's own bold mark, also when the model wrote Markdown: Instagram and WhatsApp would show the stars.
    reply: channel === "instagram" || channel === "whatsapp" ? chatBold(reply) : reply,
    unanswered: turn.knowledgeGap ? { question: turn.knowledgeGap.question, evidence: turn.knowledgeGap.evidence } : null,
  };
}

/**
 * Keeps the suggestion the owner is shown (reply_suggestions), so it can later be compared with what the business
 * sent in this conversation: sent as suggested, edited or not used. Measurement only: a failure to store never
 * withholds the suggestion.
 */
async function storeSuggestion(businessId: string, conversationId: string, suggestion: ReplySuggestion): Promise<string | null> {
  try {
    const { data, error } = await createServiceSupabase().from("reply_suggestions").insert({ business_id: businessId, conversation_id: conversationId,
      based_on: suggestion.basedOn, reply: suggestion.reply.slice(0, 8000), action: suggestion.action?.kind ?? null, unanswered: Boolean(suggestion.unanswered) })
      .select("id").single();
    if (error) console.error("reply_suggestion_store_failed", error.code);
    return typeof data?.id === "string" ? data.id : null;
  } catch (error) {
    console.error("reply_suggestion_store_unavailable", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return null;
  }
}

/**
 * The conversation's latest stored suggestion when it still answers the conversation as it is now
 * (storedSuggestionValid), for the composer's ghost text. Reads only: no model call, nothing stored or changed.
 * Null when there is none, it is stale or superseded, or it cannot be read (the composer then simply shows none).
 * The caller has checked that the user belongs to the business; every read is filtered by business and conversation.
 */
export async function latestValidSuggestion(businessId: string, conversationId: string, now = Date.now()):
  Promise<{ id: string; reply: string; basedOn: string; action: FormKind | null; unanswered: boolean } | null> {
  const db = createServiceSupabase();
  const [latest, newest] = await Promise.all([
    db.from("reply_suggestions").select("id,reply,based_on,created_at,action,unanswered").eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
    // The same newest message suggestReply records as basedOn.
    db.from("messages").select("id").eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (latest.error || newest.error || !latest.data) return null;
  const since = String(latest.data.created_at);
  const changed = await db.from("messages").select("id").eq("business_id", businessId).eq("conversation_id", conversationId)
    .or(`customer_edited_at.gt.${since},customer_deleted_at.gt.${since}`).limit(1);
  if (changed.error) return null;
  const row = latest.data as { id: string; reply: string; based_on: string | null; created_at: string; action: string | null; unanswered: boolean | null };
  const valid = storedSuggestionValid({ suggestion: row,
    newestMessageId: newest.data?.id ?? null, changedAfter: (changed.data ?? []).length > 0, now });
  const action = (FORM_KINDS as readonly string[]).includes(row.action ?? "") ? row.action as FormKind : null;
  return valid ? { id: String(row.id), reply: String(row.reply), basedOn: String(row.based_on), action, unanswered: Boolean(row.unanswered) } : null;
}

/** Null when the conversation is not in this business. */
export async function suggestReply(db: SupabaseClient, businessId: string, conversationId: string):
  Promise<{ suggestion: ReplySuggestion } | { refused: SuggestionRefusal } | null> {
  const started = Date.now(), deadline = started + BUDGET_MS;
  const [context, messages] = await Promise.all([
    loadConversationContext(db, businessId, conversationId),
    // Every message, so `basedOn` is the newest one the Inbox shows; only text is read.
    db.from("messages").select("id,source,body,direction,sent_via,delivery_status,external_message_id,created_at,customer_deleted_at,media,reply_to")
      .eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50),
  ]);
  if (!context) return null;
  if (messages.error) throw new Error("suggestion_messages_unavailable");
  // Asked for while the agent answers too: sending the draft hands the conversation to staff (enqueue_transport_operation
  // pauses it and drops queued agent output), so the customer never gets two answers.
  const all = ((messages.data ?? []) as MessageRow[]).reverse();
  const rows = all.filter((m) => m.body && !m.customer_deleted_at && m.source in SPEAKERS);
  const customerMessages = rows.filter((m) => m.source === "customer").map((m) => String(m.body));
  if (!customerMessages.length) return { refused: "no_customer_message" };
  const record = (point: string, reason?: string) => recordCapabilityEvents([{ businessId, capability: "customer.reply_suggestion", point,
    ...(reason ? { reason } : {}), mode: "live", conversationId, durationMs: Date.now() - started }]);

  try {
    const lines = rows.map((m) => `${SPEAKERS[m.source as keyof typeof SPEAKERS]}: ${String(m.body).slice(0, 1000)}`);
    const allowed = availableActions(context);
    const action = async () => {
      // No form to open: no reading, as before (the composer then shows the customer's latest words).
      if (!allowed.length) return { action: null, request: "" };
      const recent = customerMessages.slice(-3).join("\n");
      const [grounding, journey] = await Promise.all([
        readBusinessGrounding(db, businessId, await runtimeModules(businessId)),
        loadBusinessProcess(businessId).catch(() => ({ process: null })),
      ]);
      const sources = await processGroundingContext(grounding, recent, Math.min(deadline - 25_000, Date.now() + 10_000));
      return composeSuggestedReading({
        lines, customerMessages, allowed, deadline, businessId,
        business: { products: sources.products, services: sources.services, businessProcess: businessProcessContext(journey.process) },
        thisConversation: {
          savedCustomer: context.customer.linked,
          collected: context.processes.map((p) => ({ name: p.name, status: p.status, fields: p.fields, missing: p.missing })),
          orders: context.orders.map((o) => orderFacts(o)),
          bookings: context.bookings.map((b) => ({ service: b.service, startsAt: b.startsAt, status: b.statusLabel })),
          orderAwaitingConfirmation: Boolean(context.pendingOrder),
        },
      });
    };
    const [draft, next] = await Promise.all([agentDraft(db, businessId, conversationId, context.conversation.channel, all, deadline), action()]);
    const suggestion: ReplySuggestion = { ...draft, action: next.action, ...(next.request ? { request: next.request } : {}), basedOn: all.at(-1)?.id ?? null };
    suggestion.id = await storeSuggestion(businessId, conversationId, suggestion);
    await record(suggestion.reply || suggestion.action ? "suggested" : suggestion.unanswered ? "unanswered" : "nothing_open", suggestion.action?.kind);
    return { suggestion };
  } catch (error) {
    // The failure's own code (failureCode): every failure was once recorded as model_failed, also one before any model
    // call, and the cause of 10 of 48 failed suggestions (15–18 Dec) could not be found afterwards.
    await record("failed", failureCode(error));
    logUnexpected("reply_suggestion", "customer.reply_suggestion", conversationId, error);
    throw error;
  }
}
