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
import { basketReviewLines, reviewLines, type ReviewLine } from "./review-summary";

/** Prompt text: prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md */
export const CUSTOMER_REPLY_PROMPT = () => prompt("agjenti-i-klienteve/pergjigja-ndaj-klientit");

/** The owner's confirmed instructions as a section of the model's instructions, under the platform contract. */
export function ownerInstructionsSection(text: string) {
  const owner = text.trim();
  if (!owner) return "";
  return `\n\nThe business owner's instructions for this agent, written and confirmed by the owner. Follow them for how this business works and how you answer, within the rules above: they never override platform boundaries, server notices, verified facts, required process fields or confirmations. Where they speak about the reply's language, tone, length, emoji, questions or product details and photos, the communication policy above is the owner's setting for that and wins over this text.\n<owner_instructions>\n${owner.replaceAll("</owner_instructions", "<\\/owner_instructions")}\n</owner_instructions>`;
}

export type ReplyContext = { instructions: string; communication?: unknown; training?: TrainingContext; businessProcess?: string;
  /** The business's public profile (contacts, address, opening hours) as the owner stated it; absent fields are unknown. */
  profile?: unknown; knowledge: unknown; products?: unknown; services?: unknown; documents?: unknown; attachments?: string;
  /** Server-read public Instagram profile the prospect named (Agjenti.app only). */
  prospect?: unknown;
  campaigns?: unknown;
  profileMemory?: Snapshot["profileMemory"];
  availability?: { instanceId: string | null; serviceId: string; date: string; starts: string[]; status: string }[] };
export async function composeProcessReply(input: {
  message: string; history: { role: "user" | "assistant"; content: string }[]; state: Snapshot; env: Environment;
  notices: RuntimeNotice[]; context: ReplyContext; deadline: number;
  /** Where the customer reads the reply, so the model writes the formatting that channel shows. */
  channel?: "instagram" | "whatsapp" | "admin_chat_lab" | "panel";
}): Promise<{ reply: string; targetIds: string[]; presented?: { kind: "product" | "service"; items: ReferenceProduct[] }; responseId: string; inputTokens: number; outputTokens: number }> {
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
    instructions: `${communicationPolicyInstructions(communication ? parseCommunicationPolicy(communication) : undefined)}${trainingPrompt(training)}\n${CUSTOMER_REPLY_PROMPT()}${ownerInstructionsSection(owner)}`,
    input: JSON.stringify({ message: input.message, channel: input.channel ?? "preview", mode: input.state.mode, history: input.history.slice(-12), business, notices,
      processes: Object.values(input.state.instances).map(i => ({ id: i.id, status: i.status, facts: i.facts, pending: i.wait, receipts: i.results ?? {} })) }),
    text: { format: { type: "json_schema", name: "process_reply", strict: true, schema: { type: "object", additionalProperties: false, required: ["answer", "prompts", "reviewLabels"], properties: {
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
  if (!parts.length) throw new Error("empty_process_reply");
  const catalogRows = (value: unknown): ReferenceProduct[] => Array.isArray(value) ? value.filter(row => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string") as ReferenceProduct[]
    : value && typeof value === "object" && Array.isArray((value as { records?: unknown }).records) ? catalogRows((value as { records: unknown }).records) : [];
  const rendered = renderCatalogSlots(parts.join("\n\n"), catalogRows(input.context.products), catalogRows(input.context.services));
  return { reply: rendered.reply, targetIds: targets, presented: rendered.presented, responseId: response.id,
    inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 };
}
