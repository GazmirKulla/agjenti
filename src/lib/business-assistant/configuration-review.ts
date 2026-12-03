import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import type { ConfigurationAuthority, ConfigurationStep } from "@/lib/actions/operations/configuration-policy";
import { AssistantError } from "./model";
import { recordSystem } from "@/lib/tracking/system-events";
import { failureCode } from "@/lib/tracking/failure";
import { assistantRequestId } from "@/lib/tracking/assistant-request";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";

/** Prompt text: prompts/asistenti/kontrolli-i-ndryshimeve.md */
export const CONFIGURATION_REVIEW_PROMPT = () => prompt("asistenti/kontrolli-i-ndryshimeve");

export type ConfigurationReview = ConfigurationAuthority & {remainingQuestion?: string};
/** The review found no evidence for a step, or asked a question: the Assistant asks the owner and changes nothing.
 * Distinguished by type, not by its text, from failures (no model, invalid output, network). */
export class ConfigurationClarification extends AssistantError {}
/** The review could not decide: no model, or an answer that does not fit the steps. Recorded as a failure, not a refusal. */
class ConfigurationReviewFailure extends AssistantError {
  constructor(message: string, readonly failure: string) { super(message); }
}
const invalid = () => new ConfigurationReviewFailure("Verifikimi i konfigurimit nuk përfundoi.", "invalid_review");
/**
 * The model's review of the configuration steps, written once with Zod: one entry per step, each echoing a step's
 * index once, with its quote and two judgements. The model is told to keep the list within 16 entries; the server
 * checks that it covers exactly this request's steps.
 */
function reviewContract(stepCount: number) {
  const entry = z.object({ step: z.int(), withinRequest: z.boolean(), factsGrounded: z.boolean(), quote: z.string() });
  return z.object({
    question: z.string(),
    remainingQuestion: z.string().refine(v => v.length <= 1000),
    steps: z.array(entry).meta({ maxItems: 16 }).refine(list => list.length === stepCount
      && list.every(item => item.step >= 0 && item.step < stepCount) && new Set(list.map(item => item.step)).size === list.length),
  });
}
export const reviewSchema = modelJsonSchema(reviewContract(0));
export type ReviewReading = z.infer<ReturnType<typeof reviewContract>>;
/** The review's shape against this request's steps; invalid_review when it does not fit. */
export function readReview(value: unknown, stepCount: number): ReviewReading {
  const read = reviewContract(stepCount).safeParse(value);
  if (!read.success) throw invalid();
  return read.data;
}

/** Semantic interpretation supplies evidence only. The configuration executor
 * separately checks actor, operation allowlist, tenant, snapshots and receipts. */
export async function reviewConfigurationRequest(businessId: string, request: string, history: {role: string; content: string}[], steps: ConfigurationStep[], context: unknown): Promise<ConfigurationReview> {
  const started = Date.now(), ref = assistantRequestId();
  const record = (point: string, reason?: string) => recordSystem("assistant.configuration_review", point, {businessId, reason, ref, durationMs: Date.now() - started});
  try {
    const review = await performReview(request, history, steps, context);
    await record("passed");
    return review;
  } catch (error) {
    if (error instanceof ConfigurationClarification) await record("clarified");
    else await record("failed", failureCode(error));
    throw error;
  }
}
async function performReview(request: string, history: {role: string; content: string}[], steps: ConfigurationStep[], context: unknown): Promise<ConfigurationReview> {
  if (!process.env.OPENAI_API_KEY) throw new ConfigurationReviewFailure("Kërkesa nuk u verifikua. Nuk u ndryshua konfigurimi.", "model_unavailable");
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 20000, maxRetries: 0 }).responses.create({
    model: modelFor("assistant"), store: false, max_output_tokens: 3000,
    instructions: CONFIGURATION_REVIEW_PROMPT(),
    // Each step carries its index, so the model echoes it instead of counting (it counted from 1).
    input: JSON.stringify({request, history, steps: steps.map((definition, index) => ({index, definition})), context}),
    text: {format: {type: "json_schema", name: "configuration_review", strict: true, schema: reviewSchema}},
  });
  if (response.status !== "completed") throw new ConfigurationReviewFailure("Verifikimi i konfigurimit nuk përfundoi.", "incomplete_review");
  let raw;
  try { raw = JSON.parse(response.output_text); } catch { throw invalid(); }
  const value = readReview(raw, steps.length);
  const question = value.question.trim();
  if (question) throw new ConfigurationClarification(question);
  // A step without evidence in this request: ask, since the change cannot be authorised as it stands.
  if (value.steps.some(item =>
    !item.quote.trim() || !request.includes(item.quote) || !item.withinRequest || !item.factsGrounded))
    throw new ConfigurationClarification("Duhet sqaruar informacioni ose ndryshimi që dëshiron përpara aktivizimit.");
  return {request, remainingQuestion:value.remainingQuestion, expires: Date.now() + 10 * 60000, evidence: value.steps.map(s => ({step:s.step,quote:s.quote}))};
}
