/**
 * The customer agent's reply (process_reply), written once with Zod. Its shape depends on the turn: one prompt
 * per server notice the reply answers (targets), one label per review line, and the optional readings for a
 * question the sources do not answer (missing) and for an owner's answer to an earlier question (resume).
 *
 * morePhotos (only when the business sends product photos) names the catalog product whose further photos the
 * customer asked for; the server checks it against the products it supplied and decides which photos are sent.
 *
 * greeting is the reply's opening, kept apart from the answer and the prompts so that it is written on every kind of turn.
 *
 * replyLanguage makes the model settle the customer's language before it writes; nothing is decided from it.
 *
 * The answer and the prompts are required: a reply without them is refused whole. The other fields are read
 * tolerantly by respond.ts (a malformed label falls back to the field's own label, a malformed reading is
 * dropped), so the contract only describes them to the model and does not check them.
 */
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { ReplyUnavailable } from "./reading-failure";

export type ReplySpec = {
  targets: string[];
  /** The review lines of each target that shows a review, by line id. */
  reviews: [string, string[]][];
  missing: boolean;
  resume: boolean;
  /** Present and true: the business sends product photos, and the reply may name one product whose further photos the customer asked to see. */
  photos?: boolean;
  /** A separate question must be grounded in the current message on process-prompt-only turns. */
  separateAnswer?: boolean;
  mayRemainSilent?: boolean;
  /** The reply follows the customer's language: the model settles which one, with their words, before it writes. */
  customerLanguage?: boolean;
  /** The business has not written in this conversation yet: the reply opens with a greeting. */
  firstReply?: boolean;
  /** The reply is given turnOutcome and names, for each sentence saying something was done or will happen, the entry that supports it. */
  claims?: boolean;
  /** The reply is given the customer's open requests (asks.ts) and says what it did with each one. */
  dispositions?: boolean;
};

const promptText = z.string().refine(v => v.trim().length > 0 && v.length <= 2000);
/** The fields a reply cannot do without: checked here, and the reply is refused whole when one fails. */
const requiredPart = (spec: ReplySpec) => ({
  answer: z.string().refine(v => v.length <= 10000),
  prompts: z.strictObject(Object.fromEntries(spec.targets.map(id => [id, promptText]))),
});

function replyContract(spec: ReplySpec) {
  return z.object({
    // First, because the model fills the fields in order.
    ...(spec.customerLanguage ? { replyLanguage: z.object({ customerWords: z.string().nullable(), language: z.string() }) } : {}),
    ...(spec.resume ? { stillRelevant: z.boolean() } : {}),
    ...(spec.photos ? { morePhotos: z.union([z.null(), z.string()]) } : {}),
    ...(spec.missing ? { unanswered: z.union([z.null(), z.object({
      // The customer's sentence before the owner's question: that one is Albanian, and the sentence took its language from it.
      evidence: z.string(), staffDecision: z.boolean(), acknowledgement: z.string(), question: z.string(), requestId: z.union([z.null(), z.string()]),
      ...(spec.dispositions ? { askId: z.union([z.null(), z.string()]) } : {}),
    })]) } : {}),
    ...(spec.mayRemainSilent ? { disposition: z.enum(["reply", "no_reply"]) } : {}),
    greeting: spec.firstReply ? z.string() : z.string().nullable(),
    ...(spec.separateAnswer ? { answerEvidence: z.string().nullable() } : {}),
    ...requiredPart(spec),
    ...(spec.dispositions ? { dispositions: z.array(z.object({ askId: z.string(), kind: z.enum(["answered", "derived", "unknown", "waiting_owner"]) })) } : {}),
    ...(spec.claims ? { claims: z.array(z.object({ ref: z.string().nullable(), kind: z.enum(["done", "will_happen"]) })) } : {}),
    reviewLabels: z.object(Object.fromEntries(spec.reviews.map(([id, lines]) => [id, z.object(Object.fromEntries(lines.map(line => [line, z.string()])))]))),
  });
}

/** The JSON Schema the model is asked to fill for this turn. */
export const replyModelSchema = (spec: ReplySpec) => modelJsonSchema(replyContract(spec));

/** The model's reply with its answer and prompts checked; the tolerant fields are returned as the model wrote them. */
export function checkReply(spec: ReplySpec, value: unknown): Record<string, unknown> & { answer: string; prompts: Record<string, string> } {
  const checked = z.object(requiredPart(spec)).safeParse(value);
  // Only the first part of the path is kept: the rest is a target id, which differs in every conversation.
  const head = checked.success ? undefined : checked.error.issues[0]?.path[0];
  if (!checked.success) throw new ReplyUnavailable("invalid_reply_targets", typeof head === "string" && /^[A-Za-z]{1,30}$/.test(head) ? head : undefined);
  return { ...(value as Record<string, unknown>), ...checked.data };
}
