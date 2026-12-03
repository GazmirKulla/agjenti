import { prompt } from "@/lib/ai/prompts/files";
import { structured } from "@/lib/ai/model";
import type { AssistantUIContext } from "./context";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";

export const REQUEST_RELATIONS = ["independent", "related", "uncertain"] as const;
/** The model's reading of how a message relates to the open request, written once with Zod. */
const relationContract = z.strictObject({ relation: z.enum(REQUEST_RELATIONS), evidence: z.string() });
export const relationSchema = modelJsonSchema(relationContract);
/** Independent only with the owner's own words; anything else keeps the prior plan. */
export function readIndependence(value: unknown, message: string): boolean {
  const read = relationContract.safeParse(value);
  return read.success && read.data.relation === "independent" && read.data.evidence.trim().length > 0 && message.includes(read.data.evidence);
}

/** Prompt text: prompts/asistenti/kerkese-e-re-apo-vazhdim.md */
export const REQUEST_RELATION_PROMPT = () => prompt("asistenti/kerkese-e-re-apo-vazhdim");

/** A new objective may start a fresh proposal, never inherit an old approval.
 * Ambiguity/provider failure retains the prior plan and its server checks. */
export async function isIndependentRequest(message: string, priorRequest: string, context?: AssistantUIContext): Promise<boolean> {
  const read = await structured({ role: "utility", name: "request_relation", schema: relationContract, timeoutMs: 10000, maxOutputTokens: 500,
    instructions: REQUEST_RELATION_PROMPT(), input: JSON.stringify({ message, priorRequest, context }) });
  return read.ok && readIndependence(read.value, message);
}
