import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import type { ConversationContext } from "@/lib/conversations/context";
import { availableActions, quotedByCustomer } from "@/lib/conversations/reply-suggestion";
import { businessCapabilities } from "@/lib/registry/business-capabilities";
import type { AttentionItem } from "./attention-model";

/**
 * Phase 2A: the owner's understanding of one attention item's conversation, with exactly one of five outcomes.
 * The reading proposes; the server decides what holds (checkUnderstanding) and nothing executes: an action is a link to
 * the manual surface or registry operation the owner already uses. A failure is its own outcome and never changes
 * the attention item, which stays as the detector found it. Unlike the inbox reply suggestion ("which form to open
 * in this chat"), this says what the business should do about the situation, including what no action covers.
 */
export const UNDERSTANDING_CONTRACT = "attention-understanding-1";
/** The reading's instructions; the service stores their hash with each reading. */
export const understandingPrompt = () => prompt("asistenti/kuptimi-i-rastit");
export const READING_FORMAT = "attention_understanding";
export const MAX_OUTPUT_TOKENS = 700;
export const OUTCOMES = ["action_recommended", "no_action_needed", "insufficient_evidence", "unsupported_action"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type Failure = "unconfigured" | "timeout" | "provider" | "incomplete" | "invalid" | "invalid_reading"
  | "budget_exhausted" | "budget_unavailable" | "budget_unpriced" | "no_conversation" | "no_customer_message" | "unavailable";

/** One step the owner can take from this conversation, offered by the server; the reading may only pick from these. */
export type OfferedAction = { id: string; label: string; href: string; module: string; capability?: keyof typeof businessCapabilities };

/** What the model is asked for: every field, each nullable; the rules between them are the server's. */
export const readingShape = z.object({
  outcome: z.enum(OUTCOMES),
  action: z.string().nullable(),
  reason: z.string(),
  evidence: z.string().nullable(),
  need: z.string().nullable(),
  missing: z.string().nullable(),
});
export type Reading = z.output<typeof readingShape>;

export type Understanding =
  | { outcome: "action_recommended"; action: OfferedAction; reason: string; evidence: string }
  | { outcome: "no_action_needed"; reason: string; evidence: string }
  | { outcome: "insufficient_evidence"; reason: string; missing: string; evidence: string | null }
  | { outcome: "unsupported_action"; reason: string; need: string; evidence: string }
  | { outcome: "failed"; failure: Failure };

const filled = (value: string | null | undefined, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * The reading's outcome when every rule holds, else failed/invalid_reading (never a softer outcome):
 * an action only from the offered list, quotes only from the customer's own lines, and each outcome with what it
 * needs (a quote for a claim about what the customer wants or said; what is missing; what is needed).
 */
export function checkUnderstanding(reading: Reading, offered: readonly OfferedAction[], customerMessages: readonly string[]): Understanding {
  const invalid = { outcome: "failed", failure: "invalid_reading" } as const;
  if (!filled(reading.reason, 400)) return invalid;
  const quoted = filled(reading.evidence, 300) && quotedByCustomer(reading.evidence!, [...customerMessages]);
  if (reading.evidence !== null && !quoted) return invalid;
  const reason = reading.reason.trim(), evidence = reading.evidence?.trim() ?? null;
  switch (reading.outcome) {
    case "action_recommended": {
      const action = offered.find(a => a.id === reading.action);
      return action && evidence ? { outcome: "action_recommended", action, reason, evidence } : invalid;
    }
    case "no_action_needed":
      return reading.action === null && evidence ? { outcome: "no_action_needed", reason, evidence } : invalid;
    case "insufficient_evidence":
      return reading.action === null && filled(reading.missing, 300) ? { outcome: "insufficient_evidence", reason, missing: reading.missing!.trim(), evidence } : invalid;
    case "unsupported_action":
      return reading.action === null && evidence && filled(reading.need, 300) ? { outcome: "unsupported_action", reason, need: reading.need!.trim(), evidence } : invalid;
  }
}

/** Items whose evidence is one conversation (an order through its conversation). Aggregates are not read. */
export function understandable(item: Pick<AttentionItem, "kind" | "id">) {
  return ["waiting_lead", "unanswered_customer", "stalled_order"].includes(item.kind) && /^(lead|unanswered|order):[0-9a-f-]{36}$/i.test(item.id);
}

/**
 * The steps this conversation offers, from what the server knows: the forms the Inbox would open, the conversation's
 * orders and pending order, the open customer questions it waits on, and the agent's state. Labels are UI text.
 */
export function offeredActions(input: { slug: string; conversationId: string; context: ConversationContext; openQuestions: { id: string }[] }): OfferedAction[] {
  const base = `/b/${input.slug}`, chat = `${base}/inbox/${encodeURIComponent(input.conversationId)}`;
  const forms = availableActions(input.context);
  // Every saved order can still be reconciled or corrected; a draft is not an order yet.
  const open = input.context.orders.filter(order => order.status !== "draft");
  const actions: OfferedAction[] = [
    { id: "reply", label: "Përgjigju klientit", href: chat, module: "inbox" },
    ...(forms.includes("order") ? [{ id: "create_order", label: "Hap porosinë", href: chat, module: "orders" }] : []),
    ...(forms.includes("booking") ? [{ id: "create_booking", label: "Hap rezervimin", href: chat, module: "bookings" }] : []),
    ...(forms.includes("customer") ? [{ id: "save_customer", label: "Ruaj kontaktin", href: chat, module: "inbox" }] : []),
    ...(input.context.pendingOrder ? [{ id: "confirm_order", label: "Shqyrto porosinë që pret konfirmim", href: chat, module: "orders", capability: "order.submit" as const }] : []),
    ...open.map(order => ({ id: `update_order:${order.orderNumber}`, label: `Përditëso porosinë #${order.orderNumber}`,
      href: `${base}/orders?order=${encodeURIComponent(order.id)}`, module: "orders", capability: "order.reconcile" as const })),
    ...input.openQuestions.map(question => ({ id: `answer_question:${question.id}`, label: "Përgjigju pyetjes së klientit",
      href: `${base}/agents/learn?tab=shqyrtim#pyetjet`, module: "knowledge", capability: "knowledge.answer_request" as const })),
    ...(input.context.conversation.status === "paused" ? [{ id: "resume_agent", label: "Rifillo agjentin në bisedë", href: chat, module: "inbox", capability: "conversation.resume" as const }] : []),
  ];
  return actions;
}

export type ReadingInput = {
  item: { kind: string };
  /** "klienti: …", "biznesi: …", "agjenti: …", oldest first. */
  conversation: string[];
  customerMessages: string[];
  offered: OfferedAction[];
  /** The business's catalog and process, already cut to size. */
  business: string;
  thisConversation: Record<string, unknown>;
  timeoutMs: number;
  /** The business the usage is attributed to; without it the enclosing attribution applies. */
  businessId?: string;
};

/**
 * The one reading, used by the service and by the AIB: the prompt, the conversation and the offered steps go to the
 * Model Port; what comes back is checked by the server before anyone sees it. A model failure is returned as is.
 */
export async function readUnderstanding(input: ReadingInput): Promise<{ ok: true; value: Understanding } | { ok: false; reason: ModelFailure }> {
  const reading = await structured({
    role: "assistant", name: READING_FORMAT, schema: readingShape, businessId: input.businessId, instructions: understandingPrompt(),
    timeoutMs: input.timeoutMs, maxOutputTokens: MAX_OUTPUT_TOKENS,
    input: JSON.stringify({ item: input.item, conversation: input.conversation.join("\n"), business: input.business,
      thisConversation: input.thisConversation, offeredActions: input.offered.map(a => ({ id: a.id, label: a.label })) }),
  });
  return reading.ok ? { ok: true, value: checkUnderstanding(reading.value, input.offered, input.customerMessages) } : reading;
}
