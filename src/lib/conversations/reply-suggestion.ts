import type { SupabaseClient } from "@supabase/supabase-js";
import OpenAI from "@/lib/ai/openai";
import { prompt } from "@/lib/ai/prompts/files";
import { modelFor } from "@/lib/agents/model";
import { agentConfigurationColumns } from "@/lib/agents/configuration";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { communicationPolicyInstructions, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { agentProfileContext, readProfile } from "@/lib/business-profile/model";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { retrieveBusinessSources } from "@/lib/catalogs/retrieval";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { renderCatalogSlots } from "@/lib/orchestration/catalog-presentation";
import { processGroundingContext } from "@/lib/orchestration/grounding-context";
import { ownerInstructionsSection } from "@/lib/orchestration/respond";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { loadConversationContext, type ConversationContext } from "./context";
import type { FormKind } from "./form-prefill";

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
export type SuggestionRefusal = "agent_active" | "no_customer_message";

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

/** Shape, allowed action and quotes; anything that does not hold is dropped, never repaired. */
export function checkSuggestion(raw: unknown, input: { allowed: FormKind[]; customerMessages: string[] }) {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const reply = typeof value.reply === "string" && value.reply.length <= 4000 ? value.reply.trim() : "";
  const rawAction = value.action && typeof value.action === "object" && !Array.isArray(value.action) ? value.action as Record<string, unknown> : null;
  const action: SuggestedAction | null = rawAction && input.allowed.includes(rawAction.kind as FormKind)
    && typeof rawAction.reason === "string" && rawAction.reason.trim() && rawAction.reason.length <= 400
    && typeof rawAction.evidence === "string" && rawAction.evidence.length <= 400 && quotedByCustomer(rawAction.evidence, input.customerMessages)
    ? { kind: rawAction.kind as FormKind, reason: rawAction.reason.trim(), evidence: rawAction.evidence.trim() } : null;
  const rawGap = value.unanswered && typeof value.unanswered === "object" && !Array.isArray(value.unanswered) ? value.unanswered as Record<string, unknown> : null;
  const unanswered = rawGap && typeof rawGap.question === "string" && rawGap.question.trim() && rawGap.question.length <= 500
    && typeof rawGap.evidence === "string" && rawGap.evidence.length <= 2000 && quotedByCustomer(rawGap.evidence, input.customerMessages)
    ? { question: rawGap.question.trim(), evidence: rawGap.evidence.trim() } : null;
  return { reply, action, unanswered };
}

const schema = {
  type: "object", additionalProperties: false, required: ["reply", "action", "unanswered"],
  properties: {
    reply: { type: "string" },
    action: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["kind", "reason", "evidence"],
      properties: { kind: { type: "string", enum: ["order", "booking", "customer"] }, reason: { type: "string" }, evidence: { type: "string" } } }] },
    unanswered: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["question", "evidence"],
      properties: { question: { type: "string" }, evidence: { type: "string" } } }] },
  },
};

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
    instructions: `${communicationPolicyInstructions(input.policy)}\n${prompt("agjenti-i-klienteve/sugjerimi-per-pronarin")}${ownerInstructionsSection(input.instructions)}`,
    input: JSON.stringify({ channel: input.channel, conversation: input.lines.join("\n"), availableActions: input.allowed,
      business: input.business, thisConversation: input.thisConversation }),
    text: { format: { type: "json_schema", name: "owner_reply_suggestion", strict: true, schema } },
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
  // While the agent answers by itself, a second writer would answer the same customer twice.
  if (context.conversation.status === "active") return { refused: "agent_active" };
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
    const reply = composed.reply ? renderCatalogSlots(composed.reply, catalogRows(sources.products), catalogRows(sources.services)).reply : "";
    const suggestion: ReplySuggestion = { ...composed, reply, basedOn: all.at(-1)?.id ?? null };
    await record(reply || suggestion.action ? "suggested" : suggestion.unanswered ? "unanswered" : "nothing_open", suggestion.action?.kind);
    return { suggestion };
  } catch (error) {
    await record("failed", error instanceof Error && /^suggestion_[a-z_]+$/.test(error.message) ? error.message : "model_failed");
    throw error;
  }
}
