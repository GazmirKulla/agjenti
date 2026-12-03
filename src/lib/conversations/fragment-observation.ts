import { prompt } from "@/lib/ai/prompts/files";
import { structured } from "@/lib/ai/model";
import { z } from "zod";

/** Prompt text: prompts/agjenti-i-klienteve/mesazhet-e-copezuara.md */
export const FRAGMENT_OBSERVATION_PROMPT = () => prompt("agjenti-i-klienteve/mesazhet-e-copezuara");
export const FRAGMENT_KINDS = ["fragment", "continuation", "close", "separate"] as const;
/** The model's hint on how a short message relates to the ones before it, written once with Zod. */
export const fragmentHint = z.strictObject({ kind: z.enum(FRAGMENT_KINDS) });

/** A hint that does not fit the contract counts as a separate message, as when the model is unavailable. */
export const readFragmentHint = (value: unknown): (typeof FRAGMENT_KINDS)[number] => {
  const hint = fragmentHint.safeParse(value);
  return hint.success ? hint.data.kind : "separate";
};

export async function interpretFragment(text: string): Promise<"fragment" | "continuation" | "close" | "separate"> {
  const read = await structured({ role: "utility", name: "fragment_hint", schema: fragmentHint, timeoutMs: 2000, maxOutputTokens: 100,
    instructions: FRAGMENT_OBSERVATION_PROMPT(), input: text });
  return read.ok ? readFragmentHint(read.value) : "separate";
}
