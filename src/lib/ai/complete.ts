import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/generate";

export async function completeText(params: {
  instructions: string;
  input: string;
  maxChars?: number;
}): Promise<
  | { ok: true; text: string }
  | { ok: false; error: string; reason: "missing_api_key" | "provider_error" | "empty" }
> {
  if (!process.env.OPENAI_API_KEY?.trim()) {
    return {
      ok: false,
      error: "AI nuk është konfiguruar (mungon OPENAI_API_KEY).",
      reason: "missing_api_key",
    };
  }
  try {
    // The owner waits on this: a bounded wait and no hidden retries (SDK defaults are 10 minutes and 2 retries).
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 0 });
    const response = await client.responses.create({
      model: modelFor("assistant"),
      instructions: params.instructions,
      input: params.input,
    });
    let text = response.output_text?.trim() ?? "";
    text = text.replace(/^["'«»]|["'«»]$/g, "").trim();
    if (!text) {
      return { ok: false, error: "AI nuk ktheu tekst. Provo përsëri.", reason: "empty" };
    }
    const max = params.maxChars ?? 400;
    if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
    return { ok: true, text };
  } catch (err) {
    console.error(
      "[ai.complete]",
      err instanceof Error ? err.message : err,
    );
    return {
      ok: false,
      error: "Gjenerimi dështoi. Provo përsëri pas pak.",
      reason: "provider_error",
    };
  }
}
