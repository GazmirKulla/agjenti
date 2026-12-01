import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/model";
import { renderActionMessage } from "@/lib/actions/workflow";
import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import { type RuntimeNotice, type Snapshot } from "./contracts";
import { basketPosition, definitionFor, type Environment } from "./transition";
import { trainingPrompt, type TrainingContext } from "@/lib/agents/training/model";
import { communicationPolicyInstructions, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { renderCatalogSlots } from "./catalog-presentation";
import { renderLiveSlots } from "@/lib/knowledge/live-facts";
import { basketReviewLines, reviewLines, type ReviewLine } from "./review-summary";

/** Prompt text: prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md */
export const CUSTOMER_REPLY_PROMPT = () => prompt("agjenti-i-klienteve/pergjigja-ndaj-klientit");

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
  return `\n\nMissing knowledge. When the customer asks something that the supplied business sources, profile, catalog, documents, availability and notices do not answer, never guess and report it in unanswered: evidence is the customer's own words of that question, copied exactly from message; question is that question restated for the business owner in Albanian, short and self-contained, without the customer's name or contact details; requestId is the id of the entry in openKnowledgeRequests whose answer from the owner would also answer this question, whatever its words or language (a general question covers a specific case of it), or null when none would. Report at most one question. A question the sources answer, a greeting, thanks, small talk or an answer to a process question is never unanswered; when nothing is missing, unanswered is null. ${handling}${missing.mode === "handoff" ? "" : " Everything you would say to the customer about the missing information goes in unanswered.acknowledgement, one short sentence in the conversation's language that you will check this with the business and come back to them (never a time, never a guess, never a partial or converted figure you were not given); the server decides whether it is sent. answer never mentions the missing information in any way, not that it is unknown, unspecified or cannot be worked out: it holds what the sources do answer, including the same fact the customer asked about when the sources give it only in another unit, currency or form (a price in another currency is still that price). Facts about something else (another place, product, service or date) are not that answer and are not added. answer is an empty string when the sources answer nothing the customer asked."}`;
}

/** Customer reply instructions for verified live values (business.liveFacts); slots are filled by the server. */
export const LIVE_FACTS_SECTION = "\n\nLive values. business.liveFacts are values the server read today from the source the owner chose for a piece of knowledge, each verified on that source: id, what it is (purpose), who publishes it, status, value and the date the source gives it. Use them only for what their purpose says. Never write a live value or a number computed from it yourself: write [[fact:<id>]] where the value goes, and [[calc:<expression>]] for a number computed from it, with only the ids, the customer's own numbers and + - * / ( ), for example [[calc:20*f1]] for 20 euros in lek at the rate f1; the server writes the result. Say whose value it is and its date when you give it (for example: according to the official rate of the Bank of Albania of 27.11). A value with status stale is older than the owner wanted: give it with its date as the latest known. A value with status unavailable could not be read: do not give or estimate it; it is information the sources do not contain. Round nothing yourself and add no other currency or unit.";

export type ReplyContext = { instructions: string; communication?: unknown; training?: TrainingContext; businessProcess?: string;
  /** The business's public profile (contacts, address, opening hours) as the owner stated it; absent fields are unknown. */
  profile?: unknown; knowledge: unknown; products?: unknown; services?: unknown; documents?: unknown; attachments?: string;
  /** Server-read public Instagram profile the prospect named (Agjenti.app only). */
  prospect?: unknown;
  campaigns?: unknown;
  profileMemory?: Snapshot["profileMemory"];
  /** Verified live values for the knowledge chosen for this reply (server-read; never page text). */
  liveFacts?: import("@/lib/knowledge/live-facts").LiveFact[];
  availability?: { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string }[] };
export async function composeProcessReply(input: {
  message: string; history: { role: "user" | "assistant"; content: string }[]; state: Snapshot; env: Environment;
  notices: RuntimeNotice[]; context: ReplyContext; deadline: number;
  /** Where the customer reads the reply, so the model writes the formatting that channel shows. */
  channel?: "instagram" | "whatsapp" | "admin_chat_lab" | "panel";
  /** Present: the reply may report one unanswered question, and handles it as the owner chose. */
  missing?: MissingKnowledgeContext;
  /** Present: no new message; the owner answered what the customer asked earlier, and the reply decides from the
   * conversation whether the customer still needs it. */
  resume?: ResumeContext;
}): Promise<{ reply: string; liveFactsUsed?: string[]; unanswered?: UnansweredReading; resumeRelevant?: boolean; targetIds: string[]; presented?: { kind: "product" | "service"; items: ReferenceProduct[] }; responseId: string; inputTokens: number; outputTokens: number }> {
  const remaining = input.deadline - Date.now();
  if (remaining < 1000 || !process.env.OPENAI_API_KEY?.trim()) throw new Error("reply_unavailable");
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
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: Math.min(18000, remaining), maxRetries: 0 }).responses.create({
    model: modelFor("customer"), store: false, max_output_tokens: 2200,
    instructions: `${communicationPolicyInstructions(communication ? parseCommunicationPolicy(communication) : undefined)}${trainingPrompt(training)}\n${CUSTOMER_REPLY_PROMPT()}${input.missing ? missingKnowledgeSection(input.missing) : ""}${input.resume ? RESUME_SECTION : ""}${input.context.liveFacts?.length ? LIVE_FACTS_SECTION : ""}${ownerInstructionsSection(owner)}`,
    input: JSON.stringify({ message: input.message, channel: input.channel ?? "preview", mode: input.state.mode, history: input.history.slice(-12), business, notices,
      processes: Object.values(input.state.instances).map(i => ({ id: i.id, status: i.status, facts: i.facts, pending: i.wait, receipts: i.results ?? {} })),
      ...(input.missing ? { openKnowledgeRequests: input.missing.requests } : {}),
      ...(input.resume ? { resume: input.resume } : {}) }),
    text: { format: { type: "json_schema", name: "process_reply", strict: true, schema: { type: "object", additionalProperties: false,
      required: ["answer", "prompts", "reviewLabels", ...(input.missing ? ["unanswered"] : []), ...(input.resume ? ["stillRelevant"] : [])], properties: {
      ...(input.resume ? { stillRelevant: { type: "boolean" } } : {}),
      ...(input.missing ? { unanswered: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["evidence", "question", "requestId", "acknowledgement"], properties: {
        evidence: { type: "string" }, question: { type: "string" }, requestId: { anyOf: [{ type: "null" }, { type: "string" }] }, acknowledgement: { type: "string" } } }] } } : {}),
      answer: { type: "string" }, prompts: { type: "object", additionalProperties: false, required: targets,
        properties: Object.fromEntries(targets.map(id => [id, { type: "string" }])) },
      reviewLabels: { type: "object", additionalProperties: false, required: [...reviews.keys()],
        properties: Object.fromEntries([...reviews].map(([id, lines]) => [id, { type: "object", additionalProperties: false,
          required: lines.map(l => l.id), properties: Object.fromEntries(lines.map(l => [l.id, { type: "string" }])) }])) },
    } } } },
  });
  if (response.status !== "completed" || Date.now() > input.deadline) throw new Error("reply_incomplete");
  const parsed = JSON.parse(response.output_text);
  if (!parsed || typeof parsed.answer !== "string" || parsed.answer.length > 10000 || !parsed.prompts || typeof parsed.prompts !== "object" || Array.isArray(parsed.prompts)
    || Object.keys(parsed.prompts).length !== targets.length
    || targets.some(id => !Object.hasOwn(parsed.prompts, id) || typeof parsed.prompts[id] !== "string" || !parsed.prompts[id].trim() || parsed.prompts[id].length > 2000)) throw new Error("invalid_reply_targets");
  const parts = [parsed.answer.trim(), ...targets.map(targetId => {
    const p = { targetId, text: parsed.prompts[targetId] as string };
    const notice = notices.find(n => n.targetId === p.targetId)!;
    const labels = parsed.reviewLabels?.[targetId];
    // A label is presentation only; a missing or malformed one falls back to the field's own label.
    const label = (line: ReviewLine) => { const l = labels?.[line.id]; return typeof l === "string" && l.trim() && l.length <= 80 && !/[\r\n]/.test(l) ? l.trim() : line.field; };
    const review = notice.review?.map(line => `${label(line)}: ${line.value}`).join("\n");
    return review ? `${review}\n\n${p.text.trim()}` : p.text.trim();
  })].filter(Boolean);
  const unanswered = input.missing ? unansweredReading(parsed.unanswered) : undefined;
  // Nothing to say is only a valid outcome with an unanswered question: the coordinator decides whether to wait.
  const resumeRelevant = input.resume ? parsed.stillRelevant === true : undefined;
  if (!parts.length && !unanswered && !(input.resume && !resumeRelevant)) throw new Error("empty_process_reply");
  const catalogRows = (value: unknown): ReferenceProduct[] => Array.isArray(value) ? value.filter(row => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string") as ReferenceProduct[]
    : value && typeof value === "object" && Array.isArray((value as { records?: unknown }).records) ? catalogRows((value as { records: unknown }).records) : [];
  const catalog = renderCatalogSlots(parts.join("\n\n"), catalogRows(input.context.products), catalogRows(input.context.services));
  // Live values and the arithmetic over them are written by the server; a slot it cannot fill fails the reply.
  const live = renderLiveSlots(catalog.reply, input.context.liveFacts ?? []);
  const rendered = { ...catalog, reply: live.text };
  return { reply: rendered.reply, ...(live.used.length ? { liveFactsUsed: live.used } : {}), ...(unanswered ? { unanswered } : {}), ...(resumeRelevant !== undefined ? { resumeRelevant } : {}), targetIds: targets, presented: rendered.presented, responseId: response.id,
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
