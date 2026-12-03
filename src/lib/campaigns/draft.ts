import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { prompt } from "@/lib/ai/prompts/files";
import { attributeAiUsage } from "@/lib/ai/usage";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";

/** Three campaign texts, written once with Zod; each must say something and fit a message (700 characters). */
export const draftsContract = z.object({ variants: z.array(z.string().refine(v => v.trim().length > 0 && v.length <= 700)).length(3) });
export const draftsSchema = modelJsonSchema(draftsContract);
/** The model's three texts, or draft_unavailable when any does not hold. Extra keys are ignored, as before. */
export function readDrafts(raw: unknown): string[] {
  const checked = draftsContract.safeParse(raw);
  if (!checked.success) throw new Error("draft_unavailable");
  return checked.data.variants;
}
/** No recipient identities or conversation history enter this model request. */
export async function suggestCampaignCopy(businessId: string, body: unknown, terms: unknown) {
  if (typeof body !== "string" || typeof terms !== "string" || body.length > 1000 || terms.length > 1000 || !(body.trim() || terms.trim())) throw new Error("invalid_input");
  attributeAiUsage(businessId);
  const response = await new OpenAI({ timeout: 15000, maxRetries: 0 }).responses.create({ model: modelFor("utility"), store: false, max_output_tokens: 1200,
    instructions: prompt("fushatat/variantet-e-tekstit"), input: JSON.stringify({ draft: body, terms, variables: ["{{emri}}", "{{biznesi}}"] }),
    text: { format: { type: "json_schema", name: "campaign_drafts", strict: true, schema: draftsSchema } },
  });
  if (response.status !== "completed") throw new Error("draft_unavailable");
  return readDrafts(JSON.parse(response.output_text));
}
