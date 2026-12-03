import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { briefingPeriods, type BriefingPeriod } from "./briefing-model";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";

/** The model's reading of a summary request, written once with Zod (the period as a typed enum or null, as the
 * model has always been asked). It counts only with a period and the owner's own words. */
const briefingContract = z.strictObject({
  period: z.literal([...briefingPeriods, null]).meta({ type: ["string", "null"] }),
  evidence: z.union([z.string(), z.null()]),
});
export const briefingSchema = modelJsonSchema(briefingContract);
export function readBriefingIntent(value: unknown, text: string): BriefingPeriod | null {
  const read = briefingContract.safeParse(value);
  if (!read.success || read.data.period === null || typeof read.data.evidence !== "string" || !read.data.evidence.trim() || !text.includes(read.data.evidence)) return null;
  return read.data.period;
}

/** Prompt text: prompts/asistenti/permbledhja-e-periudhes.md */
export const BRIEFING_INTENT_PROMPT = () => prompt("asistenti/permbledhja-e-periudhes");
/** Read-only semantic shortcut. All other requests retain the existing assistant path. */
export async function briefingQuestion(text: string): Promise<BriefingPeriod | null> {
  if (!text.trim() || !process.env.OPENAI_API_KEY?.trim()) return null;
  try {
    const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 5000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 150,
      instructions: BRIEFING_INTENT_PROMPT(),
      input: text,
      text: { format: { type: "json_schema", name: "briefing_intent", strict: true, schema: briefingSchema } },
    });
    return readBriefingIntent(JSON.parse(response.output_text), text);
  } catch { return null; }
}
