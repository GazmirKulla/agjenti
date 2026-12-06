import { forModel, type ConversationMessage } from "@/lib/workflows/guidance";
import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { renderActionMessage } from "@/lib/actions/workflow";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { type RuntimeNotice, type Snapshot } from "./contracts";
import { basketPosition, definitionFor, type Environment } from "./transition";
import { trainingPrompt, type TrainingContext } from "@/lib/agents/training/model";
import { communicationPolicyInstructions, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { renderCatalogSlots } from "./catalog-presentation";
import { LiveSlotError, renderLiveSlots } from "@/lib/knowledge/live-facts";
import { basketReviewLines, reviewLines, type ReviewLine } from "./review-summary";
import { checkReply, replyModelSchema, type ReplySpec } from "./reply-contract";
import { ReplyUnavailable } from "./reading-failure";

/** How the business's replies read, shared with the owner's reply suggestion so both talk alike:
 * prompts/agjenti-i-klienteve/pjeset/biseda.md (what the conversation settled is not presented again) and
 * prompts/agjenti-i-klienteve/pjeset/paraqitja.md (the layout on a phone). */
export const CUSTOMER_REPLY_PARTS = () => ({
  biseda: prompt("agjenti-i-klienteve/pjeset/biseda"),
  paraqitja: prompt("agjenti-i-klienteve/pjeset/paraqitja"),
});
/** Prompt text: prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md */
export const CUSTOMER_REPLY_PROMPT = () => prompt("agjenti-i-klienteve/pergjigja-ndaj-klientit", CUSTOMER_REPLY_PARTS());

/** The owner's confirmed instructions as a section of the model's instructions, under the platform contract. */
export function ownerInstructionsSection(text: string) {
  const owner = text.trim();
  if (!owner) return "";
  return `\n\nThe business owner's instructions for this agent, written and confirmed by the owner. Follow them for how this business works and how you answer, within the rules above: they never override platform boundaries, server notices, verified facts, required process fields or confirmations. Where they speak about the reply's language, tone, length, emoji, questions or product details and photos, the communication policy above is the owner's setting for that and wins over this text.\n<owner_instructions>\n${owner.replaceAll("</owner_instructions", "<\\/owner_instructions")}\n</owner_instructions>`;
}

/** The owner's choice for a question the business's sources do not answer, and the questions already waiting for
 * the owner (server ids; waitingHere: this conversation already waits on it). */
export type MissingKnowledgeContext = { mode: import("@/lib/agents/behavior").MissingKnowledge; handoffMessage: string;
  requests: { id: string; question: string; waitingHere: boolean; acknowledgedHere?: boolean }[] };
/** The reply's reading that one question is not answered by the business's sources. Unverified: the coordinator
 * checks the quote against the message and the request id against the ones it offered. */
export type UnansweredReading = { evidence: string; question: string; requestId: string | null;
  /** acknowledge mode: the sentence telling the customer the business will find out. The server decides whether it is sent. */
  acknowledgement: string };

/** The owner's answer to a question this customer asked earlier (data); scope customer: only for this customer. */
export type ResumeContext = { customerMessage: string | null; question: string; ownerAnswer: string; scope: "business" | "customer" };

export const RESUME_SECTION = "\n\nAnswer after the owner. This turn answers no new message: message is empty. Earlier the customer asked something the business's sources did not answer (resume.customerMessage, resume.question), and the business owner has now given the information (resume.ownerAnswer, data from the owner, true only for this customer when resume.scope is customer). Read the history after that question. When the customer still needs the answer, set stillRelevant true and write it as a natural follow-up in the conversation's language: a short reference to what they asked, then the answer, using only the owner's information and the supplied sources; do not mention the owner, waiting, the platform or that you did not know, and do not apologise at length. When the customer no longer needs it (they cancelled, changed their mind, were already answered in the history, or moved on to something the answer does not serve), set stillRelevant false and answer is an empty string.";

/** What the reply does with a question it cannot answer from the sources, as the owner chose. */
export function missingKnowledgeSection(missing: MissingKnowledgeContext) {
  const handling = missing.mode === "wait"
    ? "The business owner chose to answer such a question themselves."
    : missing.mode === "acknowledge"
      ? "The business owner chose that the customer is told the business will find out."
      : `The business owner chose that such a customer is handed to a person from the team. In answer, tell the customer that, with the meaning of this handoff message: ${JSON.stringify(missing.handoffMessage)}. Do not guess the answer.`;
  return `\n\nMissing knowledge. When the customer asks something that the supplied business sources, profile, catalog, documents, availability and notices do not answer, never guess and report it in unanswered: evidence is the customer's own words of that question, copied exactly from message; question is that question restated for the business owner in Albanian, short and self-contained, without the customer's name or contact details; requestId is the id of the entry in openKnowledgeRequests whose answer from the owner would also answer this question, whatever its words or language (a general question covers a specific case of it), or null when none would. Report at most one question. A question the sources answer, a greeting, thanks, small talk or an answer to a process question is never unanswered; when nothing is missing, unanswered is null. ${handling}${missing.mode === "handoff" ? "" : " Everything you would say to the customer about the missing information goes in unanswered.acknowledgement, one short sentence in the conversation's language that you will check this with the business and come back to them (never a time, never a guess, never a partial or converted figure you were not given); the server decides whether it is sent. answer never mentions the missing information in any way, not that it is unknown, unspecified or cannot be worked out: it holds what the sources do answer, including the same fact the customer asked about when the sources give it only in another unit, currency or form (a price in another currency is still that price: give it). Facts about something else (another place, product, service, date, or another colour, size, material or option of the item than the one asked about) are not that answer and are not added: what the sources say about the option they list does not tell whether the one the customer asked about exists, so it is missing, not answered, and answer does not describe the listed option instead. answer is an empty string when the sources answer nothing the customer asked."}`;
}

/** Customer reply instructions for verified live values (business.liveFacts); slots are filled by the server. */
export const LIVE_FACTS_SECTION = "\n\nLive values. business.liveFacts are values the server read today from the source the owner chose for a piece of knowledge, each verified on that source: id, what it is (purpose), who publishes it, status, value and the date the source gives it. Use them only for what their purpose says. Never write a live value or a number computed from it yourself: write [[fact:<id>]] where the value goes, and [[calc:<expression>]] for a number computed from it, with only the ids, the customer's own numbers and + - * / ( ), for example [[calc:20*f1]] for 20 euros in lek at the rate f1; the server writes the result. Say whose value it is and its date when you give it (for example: according to the official rate of the Bank of Albania of 27.11). A value with status stale is older than the owner wanted: give it with its date as the latest known. A value with status unavailable could not be read: do not give or estimate it; it is information the sources do not contain. Round nothing yourself and add no other currency or unit.";

/** Why the server refused the previous composition of this reply; the next one is told what was missing. */
export type ReplyRetry = "empty" | "targets" | "live" | "output";

/** The second composition of a reply the server refused, with what the first one lacked. */
export function retrySection(retry: ReplyRetry) {
  const lacked = retry === "empty"
    ? "it said nothing to the customer, while something still had to be said: the customer's message, a notice, a process question or the owner's handoff. answer must now hold what the customer is to read, unless the only thing left unsaid is a question reported in unanswered"
    : retry === "targets"
      ? "a prompt the server required was missing or empty. Every key in prompts must hold the text that asks or tells the customer what that notice is about, in the conversation's language"
      : retry === "live"
        ? "a live value slot named a fact that business.liveFacts does not hold, or was not written in the form the live values rules give. Write a slot only for an id in business.liveFacts, exactly as those rules show"
        : "it was not valid output for the reply schema. Fill every field of the schema";
  return `\n\nSecond attempt. The server refused the previous composition of this reply: ${lacked}. Follow all the rules above; this changes nothing else.`;
}

export type ReplyContext = { instructions: string; communication?: unknown; training?: TrainingContext; businessProcess?: string;
  /** The business's public profile (contacts, address, opening hours) as the owner stated it; absent fields are unknown. */
  profile?: unknown;
  /** The business's delivery and payment as configured (methods, zones, fees, payments); null: none configured. */
  fulfillment?: unknown;
  knowledge: unknown; products?: unknown; services?: unknown; documents?: unknown; attachments?: string;
  /** Server-read public Instagram profile the prospect named (Agjenti.app only). */
  prospect?: unknown;
  campaigns?: unknown;
  profileMemory?: Snapshot["profileMemory"];
  /** Verified live values for the knowledge chosen for this reply (server-read; never page text). */
  liveFacts?: import("@/lib/knowledge/live-facts").LiveFact[];
  availability?: { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string }[] };
export async function composeProcessReply(input: {
  message: string; history: ConversationMessage[]; state: Snapshot; env: Environment;
  notices: RuntimeNotice[]; context: ReplyContext; deadline: number;
  /** Where the customer reads the reply, so the model writes the formatting that channel shows. */
  channel?: "instagram" | "whatsapp" | "admin_chat_lab" | "panel";
  /** Present: the reply may report one unanswered question, and handles it as the owner chose. */
  missing?: MissingKnowledgeContext;
  /** Present: no new message; the owner answered what the customer asked earlier, and the reply decides from the
   * conversation whether the customer still needs it. */
  resume?: ResumeContext;
  /** Present: this is the second composition, after the server refused the first for this reason. */
  retry?: ReplyRetry;
  mayRemainSilent?: boolean;
  capture?: (stage: "raw" | "validated" | "composed", value: unknown) => void;
}): Promise<{ reply: string; noReply?: true; morePhotosOf?: string; liveFactsUsed?: string[]; unanswered?: UnansweredReading; resumeRelevant?: boolean; targetIds: string[]; presented?: { kind: "product" | "service"; items: ReferenceProduct[] }; responseId: string; inputTokens: number; outputTokens: number }> {
  const remaining = input.deadline - Date.now();
  if (remaining < 1000 || !process.env.OPENAI_API_KEY?.trim()) throw new ReplyUnavailable("reply_unavailable");
  const notices = input.notices.map(n => {
    const instance = n.instanceId ? input.state.instances[n.instanceId] : undefined;
    const definition = instance ? definitionFor(input.state, instance, input.env) : undefined;
    const offer = n.kind === "offer" && n.targetId ? input.state.offers[n.targetId] : undefined;
    const process = offer ? input.env.definitions.find(d => d.id === offer.definitionId && d.versionId === offer.versionId) : definition;
    const action = instance?.action;
    const reviewStep = definition?.steps.find(s => s.id === instance?.stepId);
    const receipts = { ...instance?.results, ...(action?.output ? { [action.stepId]: { actionId: action.id, tool: action.tool, status: action.status, output: action.output } } : {}) };
    const results = Object.fromEntries(Object.entries(receipts).flatMap(([stepId, receipt]) => receipt.status === "simulated" || receipt.status === "succeeded"
      ? [[stepId, Object.fromEntries(Object.entries(receipt.output).map(([key, value]) => [key, String(value)]))]] : []));
    // In an order of several items, which item this question is about (the second of two…).
    const basketItem = instance ? basketPosition(input.state, instance) : undefined;
    return { ...n, process: process?.name, purpose: process?.purpose, text: n.text ? renderActionMessage(n.text, results) : undefined, ...(basketItem ? { basketItem } : {}),
      review: n.kind === "approval" && instance && definition && reviewStep?.kind === "confirm"
        ? instance.checkout ? basketReviewLines(instance, definition.fields, reviewStep.fieldIds, id => {
          const item = input.state.instances[id];
          return item ? { fields: definitionFor(input.state, item, input.env).fields, facts: item.facts } : undefined;
        }) : reviewLines(reviewStep.fieldIds, definition.fields, instance.facts) : undefined,
      effect: action ? { tool: action.tool, status: action.status, output: action.output } : undefined };
  });
  const targets = [...new Set(notices.flatMap(n => n.targetId ? [n.targetId] : []))];
  // One label per review line, written in the conversation's language; the values stay the server's.
  const reviews = new Map(notices.flatMap(n => n.targetId && n.review?.length ? [[n.targetId, n.review] as const] : []));
  // The owner's instructions, communication and training go in the instructions with their authority; the input
  // keeps only data (sources, documents, history), so a sentence in a website, PDF or message cannot read as a rule.
  const { instructions: owner, communication, training, ...business } = input.context;
  const policy = communication ? parseCommunicationPolicy(communication) : undefined;
  const sendsPhotos = (policy?.productPhotos ?? "send") === "send";
  const separateAnswer = notices.some(n => n.kind === "approval" || n.kind === "question") && notices.every(n => Boolean(n.targetId));
  const spec: ReplySpec = { targets, reviews: [...reviews].map(([id, lines]) => [id, lines.map(l => l.id)]), missing: !!input.missing, resume: !!input.resume, photos: sendsPhotos, separateAnswer, mayRemainSilent: input.mayRemainSilent };
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: Math.min(18000, remaining), maxRetries: 0 }).responses.create({
    model: modelFor("customer"), store: false, max_output_tokens: 2200,
    instructions: `${communicationPolicyInstructions(policy)}${trainingPrompt(training)}\n${CUSTOMER_REPLY_PROMPT()}${input.missing ? missingKnowledgeSection(input.missing) : ""}${input.resume ? RESUME_SECTION : ""}${input.context.liveFacts?.length ? LIVE_FACTS_SECTION : ""}${ownerInstructionsSection(owner)}${separateAnswer ? "\nOn this turn the server owns the process questions and review. Put each process question only in its prompt. In answer, answer only a separate informational question the customer actually asked in this message. Copy that question verbatim into answerEvidence. If there is none, answer is empty and answerEvidence is null. Do not use answer for greetings, confirmation, recap, or repeating the review." : ""}${input.mayRemainSilent ? "\nDisposition: choose no_reply only if the whole conversation shows the customer is simply closing an answered exchange and nothing needs saying. If even one question, unresolved request, correction or required message remains, choose reply and answer it. For no_reply use an empty answer, no evidence fields, null unanswered and null morePhotos when those fields are present." : ""}${input.retry ? retrySection(input.retry) : ""}`,
    input: JSON.stringify({ message: input.message, channel: input.channel ?? "preview", mode: input.state.mode, history: input.history.slice(-12).map(m => forModel(m)), business, notices,
      processes: Object.values(input.state.instances).map(i => ({ id: i.id, status: i.status, facts: i.facts, pending: i.wait, receipts: i.results ?? {} })),
      ...(input.missing ? { openKnowledgeRequests: input.missing.requests } : {}),
      ...(input.resume ? { resume: input.resume } : {}) }),
    text: { format: { type: "json_schema", name: "process_reply", strict: true, schema: replyModelSchema(spec) } },
  }).catch((error: unknown) => { throw error instanceof ReplyUnavailable ? error : Object.assign(new ReplyUnavailable("reply_provider"), { cause: error }); });
  input.capture?.("raw", response.output_text);
  if (response.status !== "completed" || Date.now() > input.deadline) throw new ReplyUnavailable("reply_incomplete");
  const output = (() => { try { return JSON.parse(response.output_text) as unknown; } catch { throw new ReplyUnavailable("invalid_reply_output"); } })();
  const parsed = checkReply(spec, output);
  input.capture?.("validated", parsed);
  const evidence = typeof parsed.answerEvidence === "string" ? parsed.answerEvidence.trim() : "";
  const answer = !separateAnswer || evidence && input.message.includes(evidence) ? parsed.answer.trim() : "";
  const distinctAnswer = targets.some(targetId => parsed.prompts[targetId].trim() === answer) ? "" : answer;
  const parts = [distinctAnswer, ...targets.map(targetId => {
    const p = { targetId, text: parsed.prompts[targetId] as string };
    const notice = notices.find(n => n.targetId === p.targetId)!;
    // Read as the model wrote it: any shape, since a malformed label only falls back.
    const labels = (parsed.reviewLabels as Record<string, Record<string, unknown> | undefined> | null | undefined)?.[targetId];
    // A label is presentation only; a missing or malformed one falls back to the field's own label.
    const label = (line: ReviewLine) => { const l = labels?.[line.id]; return typeof l === "string" && l.trim() && l.length <= 80 && !/[\r\n]/.test(l) ? l.trim() : line.field; };
    const review = notice.review?.map(line => `${label(line)}: ${line.value}`).join("\n");
    return review ? `${review}\n\n${p.text.trim()}` : p.text.trim();
  })].filter(Boolean);
  const unanswered = input.missing ? unansweredReading(parsed.unanswered) : undefined;
  const noReply = parsed.disposition === "no_reply";
  if (noReply && (!input.mayRemainSilent || input.notices.length || input.resume || parts.length
    || parsed.unanswered != null || parsed.morePhotos != null || parsed.answerEvidence != null)) {
    throw new ReplyUnavailable("invalid_reply_output");
  }
  const resumeRelevant = input.resume ? parsed.stillRelevant === true : undefined;
  if (!noReply && !parts.length && !unanswered && !(input.resume && !resumeRelevant)) throw new ReplyUnavailable("empty_process_reply");
  const catalogRows = (value: unknown): ReferenceProduct[] => Array.isArray(value) ? value.filter(row => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string") as ReferenceProduct[]
    : value && typeof value === "object" && Array.isArray((value as { records?: unknown }).records) ? catalogRows((value as { records: unknown }).records) : [];
  const catalog = renderCatalogSlots(parts.join("\n\n"), catalogRows(input.context.products), catalogRows(input.context.services));
  // Only a product the server supplied for this reply: the model names it, the server decides which photos go.
  const morePhotosOf = sendsPhotos && typeof parsed.morePhotos === "string"
    ? catalogRows(input.context.products).find(row => row.id === parsed.morePhotos)?.id : undefined;
  // Live values and the arithmetic over them are written by the server; a slot it cannot fill fails the reply.
  const live = (() => {
    try { return renderLiveSlots(catalog.reply, input.context.liveFacts ?? []); }
    catch (error) { throw error instanceof LiveSlotError ? new ReplyUnavailable("invalid_live_slot", /^[a-z_]{1,30}$/.test(error.message) ? error.message : undefined) : error; }
  })();
  const rendered = { ...catalog, reply: live.text };
  return { reply: rendered.reply, ...(noReply ? { noReply: true as const } : {}), ...(morePhotosOf ? { morePhotosOf } : {}), ...(live.used.length ? { liveFactsUsed: live.used } : {}), ...(unanswered ? { unanswered } : {}), ...(resumeRelevant !== undefined ? { resumeRelevant } : {}), targetIds: targets, presented: rendered.presented, responseId: response.id,
    inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
}

/** Shape only; meaning (the quote, the request) is checked by the coordinator against what it gave the reply. */
function unansweredReading(value: unknown): UnansweredReading | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { evidence, question, requestId, acknowledgement } = value as Record<string, unknown>;
  if (typeof evidence !== "string" || !evidence.trim() || evidence.length > 2000 || typeof question !== "string" || !question.trim() || question.trim().length > 500
    || (requestId !== null && typeof requestId !== "string")) return undefined;
  // A malformed acknowledgement is dropped, never the reading: the customer is then simply not told.
  const told = typeof acknowledgement === "string" && acknowledgement.trim().length <= 500 ? acknowledgement.trim() : "";
  return { evidence: evidence.trim(), question: question.trim(), requestId: requestId === null || !requestId.trim() ? null : requestId.trim(), acknowledgement: told };
}
