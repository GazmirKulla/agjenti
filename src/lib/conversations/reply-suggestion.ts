import type { SupabaseClient } from "@supabase/supabase-js";
import OpenAI from "@/lib/ai/openai";
import { prompt } from "@/lib/ai/prompts/files";
import { modelFor } from "@/lib/ai/model-roles";
import { agentConfigurationColumns } from "@/lib/agents/configuration";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { communicationPolicyInstructions, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { agentProfileContext, readProfile } from "@/lib/business-profile/model";
import { fulfillmentForAgent } from "@/lib/fulfillment/config";
import { readCheckoutFulfillment } from "@/lib/orchestration/version-store";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { retrieveBusinessSources } from "@/lib/catalogs/retrieval";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { renderCatalogSlots } from "@/lib/orchestration/catalog-presentation";
import { processGroundingContext } from "@/lib/orchestration/grounding-context";
import { CUSTOMER_REPLY_PARTS, ownerInstructionsSection } from "@/lib/orchestration/respond";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { chatBold } from "@/lib/instagram/bold-text";
import { loadConversationContext, type ConversationContext } from "./context";
import { FORM_KINDS, type FormKind } from "./form-prefill";
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";

/**
 * "Sugjerim nga Agjenti" in the Inbox: while the agent is not answering a conversation, the owner asks it for the
 * next message to the customer and, when the conversation calls for one, the next action (one of the forms the
 * owner can open from this conversation). Read-only: nothing is sent, created or stored; the owner edits and sends
 * the message and saves the action through each form's own route. The model reads the meaning; the server checks
 * the action against what this conversation offers and every quote against the customer's own messages.
 */
export type SuggestedAction = { kind: FormKind; reason: string; evidence: string };
export type ReplySuggestion = {
  /** The draft for the customer, catalog slots already rendered; empty when nothing is open. */
  reply: string;
  action: SuggestedAction | null;
  /** A question the business's sources do not answer: the owner answers it. */
  unanswered: { question: string; evidence: string } | null;
  /** The newest message the suggestion read; a newer one makes it stale. */
  basedOn: string | null;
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

type SuggestionInput = { allowed: readonly FormKind[]; customerMessages: string[] };

/**
 * The model's suggestion, written once with Zod. Each part is checked on its own and dropped alone when it does
 * not hold, never repaired: the draft (at most 4000 characters), the action (one this conversation offers, a reason
 * and the customer's own words) and the unanswered question (with the customer's own words).
 */
function suggestionParts(input: SuggestionInput) {
  const quote = (max: number) => z.string().refine(v => v.length <= max && quotedByCustomer(v, input.customerMessages));
  return {
    reply: z.string().refine(v => v.length <= 4000),
    action: z.union([z.null(), z.object({
      kind: z.enum(FORM_KINDS as [FormKind, ...FormKind[]]).refine(kind => input.allowed.includes(kind)),
      reason: z.string().refine(v => v.trim().length > 0 && v.length <= 400),
      evidence: quote(400),
    })]),
    unanswered: z.union([z.null(), z.object({
      question: z.string().refine(v => v.trim().length > 0 && v.length <= 500),
      evidence: quote(2000),
    })]),
  };
}
export const suggestionSchema = modelJsonSchema(z.object(suggestionParts({ allowed: FORM_KINDS, customerMessages: [] })));

/** Shape, allowed action and quotes; anything that does not hold is dropped, never repaired. */
export function checkSuggestion(raw: unknown, input: SuggestionInput) {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const parts = suggestionParts(input);
  const reply = parts.reply.safeParse(value.reply);
  const action = parts.action.safeParse(value.action);
  const gap = parts.unanswered.safeParse(value.unanswered);
  return {
    reply: reply.success ? reply.data.trim() : "",
    action: action.success && action.data ? { kind: action.data.kind, reason: action.data.reason.trim(), evidence: action.data.evidence.trim() } : null,
    unanswered: gap.success && gap.data ? { question: gap.data.question.trim(), evidence: gap.data.evidence.trim() } : null,
  };
}

const catalogRows = (value: { records: unknown[] }): ReferenceProduct[] =>
  value.records.filter((row) => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string") as ReferenceProduct[];

/** The model's reading of one conversation, checked by the server. Catalog slots are left for the caller to render. */
export async function composeSuggestion(input: {
  /** "klienti: …", "biznesi: …", "agjenti: …", oldest first. */
  lines: string[]; customerMessages: string[]; allowed: FormKind[]; channel: string; deadline: number;
  instructions: string; policy?: ReturnType<typeof parseCommunicationPolicy>;
  business: Record<string, unknown>; thisConversation: Record<string, unknown>;
}) {
  const remaining = input.deadline - Date.now();
  if (remaining < 5_000 || !process.env.OPENAI_API_KEY?.trim()) throw new Error("suggestion_unavailable");
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: remaining, maxRetries: 0 }).responses.create({
    model: modelFor("customer"), store: false, max_output_tokens: 2200,
    instructions: `${communicationPolicyInstructions(input.policy)}\n${prompt("agjenti-i-klienteve/sugjerimi-per-pronarin", CUSTOMER_REPLY_PARTS())}${ownerInstructionsSection(input.instructions)}`,
    input: JSON.stringify({ channel: input.channel, conversation: input.lines.join("\n"), availableActions: input.allowed,
      business: input.business, thisConversation: input.thisConversation }),
    text: { format: { type: "json_schema", name: "owner_reply_suggestion", strict: true, schema: suggestionSchema } },
  });
  if (response.status !== "completed") throw new Error("suggestion_incomplete");
  return checkSuggestion(JSON.parse(response.output_text), { allowed: input.allowed, customerMessages: input.customerMessages });
}

/** Null when the conversation is not in this business. */
export async function suggestReply(db: SupabaseClient, businessId: string, conversationId: string):
  Promise<{ suggestion: ReplySuggestion } | { refused: SuggestionRefusal } | null> {
  const started = Date.now(), deadline = started + BUDGET_MS;
  const [context, messages] = await Promise.all([
    loadConversationContext(db, businessId, conversationId),
    // Every message, so `basedOn` is the newest one the Inbox shows; only text is read.
    db.from("messages").select("id,source,body,created_at,customer_deleted_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).limit(50),
  ]);
  if (!context) return null;
  if (messages.error) throw new Error("suggestion_messages_unavailable");
  // Asked for while the agent answers too: sending the draft hands the conversation to staff (enqueue_transport_operation
  // pauses it and drops queued agent output), so the customer never gets two answers.
  const all = (messages.data ?? []).reverse();
  const rows = all.filter((m) => m.body && !m.customer_deleted_at && m.source in SPEAKERS);
  const customerMessages = rows.filter((m) => m.source === "customer").map((m) => String(m.body));
  if (!customerMessages.length) return { refused: "no_customer_message" };
  const record = (point: string, reason?: string) => recordCapabilityEvents([{ businessId, capability: "customer.reply_suggestion", point,
    ...(reason ? { reason } : {}), mode: "live", conversationId, durationMs: Date.now() - started }]);

  try {
    const lines = rows.map((m) => `${SPEAKERS[m.source as keyof typeof SPEAKERS]}: ${String(m.body).slice(0, 1000)}`);
    const recent = customerMessages.slice(-3).join("\n");
    const history = rows.slice(-12).map((m) => ({ role: m.source === "customer" ? "user" as const : "assistant" as const, content: String(m.body).slice(0, 1000) }));
    const modules = await runtimeModules(businessId);
    const [agentRead, grounding, journey, businessRead, documents] = await Promise.all([
      db.from("ai_agents").select(agentConfigurationColumns).eq("business_id", businessId).eq("is_active", true).maybeSingle(),
      readBusinessGrounding(db, businessId, modules),
      loadBusinessProcess(businessId).catch(() => ({ process: null })),
      db.from("businesses").select("name,timezone,public_profile").eq("id", businessId).maybeSingle(),
      retrieveBusinessSources(businessId, recent, undefined, undefined, undefined, { semanticRouting: true, deadline: deadline - 25_000, history }).catch(() => null),
    ]);
    if (agentRead.error) throw new Error("suggestion_configuration_unavailable");
    const sources = await processGroundingContext(grounding, recent, Math.min(deadline - 25_000, Date.now() + 10_000));
    const allowed = availableActions(context);
    const agent = agentRead.data as { instructions?: string | null; communication?: unknown } | null;
    let policy;
    try { policy = agent?.communication ? parseCommunicationPolicy(agent.communication) : undefined; } catch { policy = undefined; }
    const composed = await composeSuggestion({
      lines, customerMessages, allowed, deadline, instructions: agent?.instructions ?? "", policy,
      channel: context.conversation.channel,
      business: {
        profile: businessRead.error || !businessRead.data ? undefined
          : agentProfileContext(readProfile(businessRead.data.public_profile), businessRead.data.name, businessRead.data.timezone ?? null),
        businessProcess: businessProcessContext(journey.process),
        fulfillment: fulfillmentForAgent(await readCheckoutFulfillment(businessId).catch(() => null)),
        ...sources,
        documents: documents ? { records: documents.documents, evidence: documents.evidence } : null,
      },
      thisConversation: {
        savedCustomer: context.customer.linked,
        collected: context.processes.map((p) => ({ name: p.name, status: p.statusLabel, fields: p.fields, missing: p.missing })),
        orders: context.orders.map((o) => ({ number: o.orderNumber, status: o.statusLabel, items: o.items, createdAt: o.createdAt })),
        bookings: context.bookings.map((b) => ({ service: b.service, startsAt: b.startsAt, status: b.statusLabel })),
        orderAwaitingConfirmation: Boolean(context.pendingOrder),
      },
    });
    const rendered = composed.reply ? renderCatalogSlots(composed.reply, catalogRows(sources.products), catalogRows(sources.services)).reply : "";
    // The chat's own bold mark, also when the model wrote Markdown: Instagram and WhatsApp would show the stars.
    const reply = context.conversation.channel === "instagram" || context.conversation.channel === "whatsapp" ? chatBold(rendered) : rendered;
    const suggestion: ReplySuggestion = { ...composed, reply, basedOn: all.at(-1)?.id ?? null };
    await record(reply || suggestion.action ? "suggested" : suggestion.unanswered ? "unanswered" : "nothing_open", suggestion.action?.kind);
    return { suggestion };
  } catch (error) {
    await record("failed", error instanceof Error && /^suggestion_[a-z_]+$/.test(error.message) ? error.message : "model_failed");
    throw error;
  }
}
