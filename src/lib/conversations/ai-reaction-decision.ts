import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/generate";
import type { ConversationStatePayload } from "@/lib/workflows/engine";
import type { ConversationMessage } from "@/lib/workflows/guidance";
import { reactionCapabilities } from "./reactions";
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";

/** Prompt text: prompts/agjenti-i-klienteve/reagimi-me-emoji.md */
export const REACTION_DECISION_PROMPT = () => prompt("agjenti-i-klienteve/reagimi-me-emoji");

export type AiReactionDecision =
  | { kind: "none"; reason: string }
  | { kind: "reaction"; emoji: string; reason: string };

export type AiReactionContext = {
  /** Accepted, tenant-scoped history BEFORE the current turn, not model memory. */
  history: ConversationMessage[];
  preparedReply: string;
  /** Determined by the coordinator's before/after state, never by the model. */
  pendingWork: boolean;
};

/** Read existing ownership only. An acknowledgement pause is not staff takeover
 * or completion of a suspended task. Never mutate facts, cursors or approvals. */
export function hasUnfinishedWork(state: ConversationStatePayload): boolean {
  const runtime = state.runtime;
  if (!runtime) return Boolean(state.staffHandoff);
  return Boolean(runtime.handoffRequested || Object.keys(runtime.offers).length
    || Object.values(runtime.instances).some(instance => !["completed", "cancelled", "failed"].includes(instance.status)
      || instance.action?.status === "running" || instance.action?.status === "unknown"));
}

export const REACTION_CLASSIFICATIONS = ["positive_closure", "ongoing", "unresolved", "negative", "ambiguous"] as const;
/** The model's reading of the conversation for a reaction, written once with Zod. The emoji is one the channel
 * supports, or null (written as a typed enum, as the model has always been asked). Extra keys are ignored. */
export const reactionContract = (supported: readonly string[]) => {
  const choices: (string | null)[] = [...supported, null];
  return z.object({
    classification: z.enum(REACTION_CLASSIFICATIONS),
    unresolvedWork: z.boolean(),
    emoji: z.literal(choices as [string | null, ...(string | null)[]]).meta({ type: ["string", "null"] }),
    confidence: z.number(),
    evidence: z.string(),
  });
};

/** A reaction only for a confident, quoted positive closure with nothing left open; anything else is no reaction. */
export function acceptReaction(value: unknown, supported: readonly string[], text: string): string | null {
  const read = reactionContract(supported).safeParse(value);
  if (!read.success) return null;
  const { classification, unresolvedWork, emoji, confidence, evidence } = read.data;
  if (classification !== "positive_closure" || unresolvedWork || confidence < .95 || confidence > 1 || emoji === null
    || !evidence.trim() || !text.includes(evidence)) return null;
  return emoji;
}

/** Optional, conservative social judgement. This cannot authorize a business
 * action or replace the normal reply. There is deliberately no keyword fallback. */
export async function decideAiReaction(input: {
  channel: string;
  text: string | null | undefined;
  autoReplyEnabled: boolean;
  humanTakeover: boolean;
  manualEmoji?: string | null;
  context?: AiReactionContext;
}): Promise<AiReactionDecision> {
  const none = (reason: string): AiReactionDecision => ({ kind: "none", reason });
  if (!input.autoReplyEnabled) return none("auto_reply_disabled");
  if (input.humanTakeover) return none("human_takeover");
  if (input.manualEmoji !== undefined && input.manualEmoji !== null) return none("manual_ownership");
  const supported = reactionCapabilities(input.channel).emoji;
  if (!supported.length) return none("unsupported_channel");
  const text = input.text?.trim() ?? "", context = input.context;
  if (!text) return none("no_text");
  if (!context || context.pendingWork) return none("unfinished_or_missing_context");
  // Do not truncate away a complaint or question in the current message/reply.
  if (text.length > 2000 || !context.preparedReply.trim() || context.preparedReply.length > 4000) return none("context_unavailable");
  const history = context.history.slice(-10);
  if (!history.some(m => m.role === "user") || !history.some(m => m.role === "assistant")
    || history.some(m => !["user", "assistant"].includes(m.role) || !m.content.trim() || m.content.length > 1200)) return none("context_unavailable");
  if (!process.env.OPENAI_API_KEY?.trim()) return none("classification_unavailable");
  try {
    const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 4000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 350,
      instructions: REACTION_DECISION_PROMPT(),
      input: JSON.stringify({ history, currentMessage: text, preparedReply: context.preparedReply, allowedEmoji: supported }),
      text: { format: { type: "json_schema", name: "ai_reaction_context", strict: true, schema: modelJsonSchema(reactionContract(supported)) } },
    });
    if (response.status !== "completed") return none("classification_unavailable");
    const emoji = acceptReaction(JSON.parse(response.output_text), supported, text);
    if (emoji === null) return none("not_positive_closure");
    return { kind: "reaction", emoji, reason: "contextual_positive_closure" };
  } catch { return none("classification_unavailable"); }
}
