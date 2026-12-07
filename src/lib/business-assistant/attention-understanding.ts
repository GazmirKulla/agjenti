import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import type { ConversationContext } from "@/lib/conversations/context";
import type { OrderFacts } from "@/lib/orders/status";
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
export const UNDERSTANDING_CONTRACT = "attention-understanding-4";
/** The reading's instructions; the service stores their hash with each reading. */
export const understandingPrompt = () => prompt("asistenti/kuptimi-i-rastit");
export const READING_FORMAT = "attention_understanding";
export const MAX_OUTPUT_TOKENS = 700;
export const OUTCOMES = ["action_recommended", "no_action_needed", "insufficient_evidence", "unsupported_action"] as const;
export type Outcome = (typeof OUTCOMES)[number];
/**
 * Who the situation waits on, as the reading judges it: the business, the customer, someone else (a courier, the
 * website), nobody (the work is done), or unclear. The server holds the outcome to it: a step is for a situation that
 * waits on someone, "nothing needed" never for one that waits on the business, an unsupported need is the business's.
 */
export const WAITING_ON = ["business", "customer", "third_party", "nobody", "unclear"] as const;
export type WaitingOn = (typeof WAITING_ON)[number];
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
  /** The number of the conversation line the quote is copied from (lines are numbered in the input); null without a quote. */
  evidenceMessage: z.number().int().nullable(),
  /** What the quoted words show, and what they reply to when they reply to the business or the agent; null without a quote. */
  evidenceShows: z.string().nullable(),
  waitingOn: z.enum(WAITING_ON),
  need: z.string().nullable(),
  missing: z.string().nullable(),
  /** The refs of the business's own records the reason rests on, copied from the input; empty for the conversation alone. */
  basis: z.array(z.string()),
});
export type Reading = z.output<typeof readingShape>;

/** One record of the business the reading was given, by the ref it may cite; the title is what the owner sees. */
export type BusinessSource = { ref: string; kind: "instructions" | "communication" | "profile" | "process" | "knowledge" | "product" | "service" | "order"; title: string };
/** What the reading is given about the business, and the records in it the reading may cite. */
export type BusinessView = { text: string; sources: BusinessSource[] };
export const MAX_BASIS = 5;
/** The business part of the input; records beyond it are left out whole and counted. */
export const MAX_BUSINESS_CHARS = 40_000;

/** A customer message as the reading sees it: its line number in the conversation, and its text. */
export type CustomerMessage = { at: number; text: string };

/** What a fresh reading adds about its evidence and the situation; absent on readings stored before contract 3. */
type Judged = { evidenceShows?: string | null; evidenceMessage?: number | null; waitingOn?: WaitingOn };
export type Understanding =
  | ({ outcome: "action_recommended"; action: OfferedAction; reason: string; evidence: string | null; basis: BusinessSource[] } & Judged)
  | ({ outcome: "no_action_needed"; reason: string; evidence: string | null; basis: BusinessSource[] } & Judged)
  | ({ outcome: "insufficient_evidence"; reason: string; missing: string; evidence: string | null; basis: BusinessSource[] } & Judged)
  | ({ outcome: "unsupported_action"; reason: string; need: string; evidence: string; basis: BusinessSource[] } & Judged)
  | { outcome: "failed"; failure: Failure };

const filled = (value: string | null | undefined, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;

/**
 * The reading's outcome when every rule holds, else failed/invalid_reading (never a softer outcome). The server checks
 * what code can check and leaves meaning to the reading:
 * - existence: a quote is the customer's own words, in the one numbered message it names (evidenceMessage), a cited
 *   record one the reading was given, a
 *   step one the server offered;
 * - relevance, stated: a quote comes with what it shows (evidenceShows), so the claim drawn from it is explicit and
 *   can be judged; the server cannot judge it, the AIB judge and the owner can;
 * - sufficiency and consistency: each outcome needs what it rests on (a step and the customer's words or an order
 *   fact; a need and a quote; what is missing; for "nothing needed", the customer's words or an order fact), and agrees with who the situation waits
 *   on (no step when nobody waits, never "nothing needed" while the business is waited on, an unsupported need is the
 *   business's);
 * - a flagged record (the stalled order, `flaggedRecord`; null when it could not be read) is answered for by that
 *   record: "nothing needed" must cite it. This checks references and structure, never that they are true.
 */
export function checkUnderstanding(reading: Reading, offered: readonly OfferedAction[], customer: readonly CustomerMessage[], sources: readonly BusinessSource[] = [], flaggedRecord?: string | null): Understanding {
  const invalid = { outcome: "failed", failure: "invalid_reading" } as const;
  if (!filled(reading.reason, 400)) return invalid;
  const refs = [...new Set(reading.basis)];
  const basis = refs.flatMap(ref => sources.filter(source => source.ref === ref));
  if (refs.length > MAX_BASIS || basis.length !== refs.length) return invalid;
  // A quote is tied to the one customer message it is copied from: what it shows is that message, at its place in time.
  if ((reading.evidence === null) !== (reading.evidenceMessage === null)) return invalid;
  const source = customer.find(message => message.at === reading.evidenceMessage);
  const quoted = filled(reading.evidence, 300) && !!source && quotedByCustomer(reading.evidence!, [source.text]);
  if (reading.evidence !== null && !quoted) return invalid;
  // A quote says what it shows; nothing is said to be shown without one.
  if (reading.evidence !== null ? !filled(reading.evidenceShows, 200) : reading.evidenceShows !== null) return invalid;
  if (!(WAITING_ON as readonly string[]).includes(reading.waitingOn)) return invalid;
  const reason = reading.reason.trim(), evidence = reading.evidence?.trim() ?? null;
  const judged: Judged = { evidenceShows: reading.evidenceShows?.trim() ?? null, evidenceMessage: reading.evidenceMessage, waitingOn: reading.waitingOn };
  const waits = reading.waitingOn;
  switch (reading.outcome) {
    case "action_recommended": {
      const action = offered.find(a => a.id === reading.action);
      // A step rests on the customer's words or on a cited order fact (a stalled order needs its update whatever was said).
      if (!action || (!evidence && !basis.some(source => source.kind === "order")) || waits === "nobody" || waits === "unclear") return invalid;
      return { outcome: "action_recommended", action, reason, evidence, basis, ...judged };
    }
    case "no_action_needed":
      if (reading.action !== null || waits === "business" || waits === "unclear") return invalid;
      // A flagged record (an order) is answered for by that record: "nothing to do" must rest on it, never on the
      // conversation alone. When the flagged record could not be read (null), nothing can show it needs nothing.
      if (flaggedRecord !== undefined && (flaggedRecord === null || !basis.some(source => source.ref === flaggedRecord))) return invalid;
      // The customer's words, or an operational fact of an order: a closed conversation alone is not "nothing needed".
      if (!evidence && !basis.some(source => source.kind === "order")) return invalid;
      return { outcome: "no_action_needed", reason, evidence, basis, ...judged };
    case "insufficient_evidence":
      return reading.action === null && filled(reading.missing, 300) ? { outcome: "insufficient_evidence", reason, missing: reading.missing!.trim(), evidence, basis, ...judged } : invalid;
    case "unsupported_action":
      return reading.action === null && evidence && waits === "business" && filled(reading.need, 300)
        ? { outcome: "unsupported_action", reason, need: reading.need!.trim(), evidence, basis, ...judged } : invalid;
  }
}

/** Items whose evidence is one conversation (an order through its conversation). Aggregates are not read. */
export function understandable(item: Pick<AttentionItem, "kind" | "id">) {
  return ["waiting_lead", "unanswered_customer", "stalled_order"].includes(item.kind) && /^(lead|unanswered|order):[0-9a-f-]{36}$/i.test(item.id);
}

/** The module each offered step opens, by the step's id (before any ":"): what a viewer must be allowed to see it. */
export const ACTION_MODULES = { reply: "inbox", create_order: "orders", create_booking: "bookings", save_customer: "inbox",
  confirm_order: "orders", update_order: "orders", answer_question: "knowledge", resume_agent: "inbox" } as const;
export const actionModule = (id: string): string | null => {
  const key = id.split(":")[0];
  return Object.hasOwn(ACTION_MODULES, key) ? ACTION_MODULES[key as keyof typeof ACTION_MODULES] : null;
};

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
    { id: "reply", label: "Përgjigju klientit", href: chat, module: ACTION_MODULES.reply },
    ...(forms.includes("order") ? [{ id: "create_order", label: "Hap porosinë", href: chat, module: ACTION_MODULES.create_order }] : []),
    ...(forms.includes("booking") ? [{ id: "create_booking", label: "Hap rezervimin", href: chat, module: ACTION_MODULES.create_booking }] : []),
    ...(forms.includes("customer") ? [{ id: "save_customer", label: "Ruaj kontaktin", href: chat, module: ACTION_MODULES.save_customer }] : []),
    ...(input.context.pendingOrder ? [{ id: "confirm_order", label: "Shqyrto porosinë që pret konfirmim", href: chat, module: ACTION_MODULES.confirm_order, capability: "order.submit" as const }] : []),
    ...open.map(order => ({ id: `update_order:${order.orderNumber}`, label: `Përditëso porosinë #${order.orderNumber}`,
      href: `${base}/orders?order=${encodeURIComponent(order.id)}`, module: ACTION_MODULES.update_order, capability: "order.reconcile" as const })),
    ...input.openQuestions.map(question => ({ id: `answer_question:${question.id}`, label: "Përgjigju pyetjes së klientit",
      href: `${base}/agents/learn?tab=shqyrtim#pyetjet`, module: ACTION_MODULES.answer_question, capability: "knowledge.answer_request" as const })),
    ...(input.context.conversation.status === "paused" ? [{ id: "resume_agent", label: "Rifillo agjentin në bisedë", href: chat, module: ACTION_MODULES.resume_agent, capability: "conversation.resume" as const }] : []),
  ];
  return actions;
}

export type ReadingInput = {
  /** The detector's kind, and for an order item the flagged order (null when it could not be read). */
  item: { kind: string; order?: OrderFacts | null };
  /** "klienti: …", "biznesi: …", "agjenti: …", oldest first; numbered from 1 when sent. */
  conversation: string[];
  /** The customer's lines among them, by number. */
  customer: CustomerMessage[];
  offered: OfferedAction[];
  /** What the business has told its Agent, from businessView. */
  business: BusinessView;
  thisConversation: Record<string, unknown>;
  /** The conversation's own records the reading may cite besides the business's (its orders). */
  records?: BusinessSource[];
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
    // The business first: the same records form a prefix the provider can cache across this business's readings.
    input: `{"business":${input.business.text},` + JSON.stringify({ item: input.item, conversation: input.conversation.map((line, index) => `[${index + 1}] ${line}`).join("\n"),
      thisConversation: input.thisConversation, offeredActions: input.offered.map(a => ({ id: a.id, label: a.label })) }).slice(1),
  });
  const flagged = input.item.order !== undefined ? input.item.order?.ref ?? null : undefined;
  return reading.ok ? { ok: true, value: checkUnderstanding(reading.value, input.offered, input.customer, [...input.business.sources, ...(input.records ?? [])], flagged) } : reading;
}

/** The business as the Agent knows it, the reading's way: records the agent's context would hold, each with a ref. */
export type BusinessFacts = {
  instructions?: string | null;
  communication?: unknown;
  profile?: unknown;
  businessProcess?: unknown;
  knowledge?: { id: string; title: string; body: string }[];
  products?: ({ id: string; name: string } & Record<string, unknown>)[];
  services?: ({ id: string; name: string } & Record<string, unknown>)[];
  /** Current values of knowledge with a live source, by knowledge id. */
  liveFacts?: { knowledgeId: string; status: string; value: string | null; sourceDate: string | null }[];
};
const MAX_INSTRUCTIONS = 8_000;

/**
 * The business part of the reading's input, at most `maxChars`: the owner's instructions, the communication policy,
 * the profile and the process first, then the knowledge, products and services ranked for this conversation, each
 * record whole or not at all (a record left out is counted, so the reading knows the list is partial).
 */
export function businessView(facts: BusinessFacts, maxChars: number): BusinessView {
  const sources: BusinessSource[] = [];
  const view: Record<string, unknown> = {};
  const size = () => JSON.stringify(view).length;
  const fixed = (key: string, kind: BusinessSource["kind"], title: string, value: unknown) => {
    if (value === undefined || value === null || value === "" || (typeof value === "object" && !Object.keys(value as object).length)) return;
    view[key] = { ref: kind, ...(typeof value === "string" ? { text: value } : { value }) };
    if (size() > maxChars) { delete view[key]; return; }
    sources.push({ ref: kind, kind, title });
  };
  fixed("instructions", "instructions", "Udhëzimet e Agjentit", facts.instructions?.slice(0, MAX_INSTRUCTIONS));
  fixed("communication", "communication", "Mënyra e komunikimit", facts.communication);
  fixed("profile", "profile", "Profili i biznesit", facts.profile);
  fixed("process", "process", "Procesi i biznesit", facts.businessProcess);
  let omitted = 0;
  const live = new Map((facts.liveFacts ?? []).map(fact => [fact.knowledgeId, fact]));
  const list = <T extends { id: string }>(key: string, kind: "knowledge" | "product" | "service", rows: T[] | undefined, title: (row: T) => string, shape: (row: T) => Record<string, unknown>) => {
    const kept: unknown[] = [];
    view[key] = kept;
    for (const row of rows ?? []) {
      const ref = `${kind}:${row.id}`;
      kept.push({ ref, ...shape(row) });
      // Room kept for the count of records left out.
      if (size() > maxChars - 32) { kept.pop(); omitted += 1; continue; }
      sources.push({ ref, kind, title: title(row).slice(0, 200) });
    }
    if (!kept.length) delete view[key];
  };
  list("knowledge", "knowledge", facts.knowledge, row => row.title, row => {
    const fact = live.get(row.id);
    return { title: row.title, body: row.body, ...(fact ? { liveValue: { status: fact.status, value: fact.value, sourceDate: fact.sourceDate } } : {}) };
  });
  const record = ({ id: _id, ...rest }: { id: string } & Record<string, unknown>) => rest;
  list("products", "product", facts.products, row => row.name, record);
  list("services", "service", facts.services, row => row.name, record);
  if (omitted) view.omittedRecords = omitted;
  return { text: JSON.stringify(view), sources };
}
