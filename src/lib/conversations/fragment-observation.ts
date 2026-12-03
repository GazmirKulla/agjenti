import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";

/** Prompt text: prompts/agjenti-i-klienteve/mesazhet-e-copezuara.md */
export const FRAGMENT_OBSERVATION_PROMPT = () => prompt("agjenti-i-klienteve/mesazhet-e-copezuara");
export const FRAGMENT_KINDS = ["fragment", "continuation", "close", "separate"] as const;
/** The model's hint on how a short message relates to the ones before it, written once with Zod. */
export const fragmentHint = z.strictObject({ kind: z.enum(FRAGMENT_KINDS) });
const fragmentSchema = modelJsonSchema(fragmentHint);

/** A hint that does not fit the contract counts as a separate message, as when the model is unavailable. */
export const readFragmentHint = (value: unknown): (typeof FRAGMENT_KINDS)[number] => {
  const hint = fragmentHint.safeParse(value);
  return hint.success ? hint.data.kind : "separate";
};

export async function interpretFragment(text: string): Promise<"fragment" | "continuation" | "close" | "separate"> {
  if (!process.env.OPENAI_API_KEY?.trim()) return "separate";
  try {
    const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 2000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 100,
      instructions: FRAGMENT_OBSERVATION_PROMPT(),
      input: text,
      text: { format: { type: "json_schema", name: "fragment_hint", strict: true,
        schema: fragmentSchema } },
    });
    return readFragmentHint(JSON.parse(response.output_text));
  } catch { return "separate"; }
}
