import { text } from "./model";

export async function completeText(params: {
  instructions: string;
  input: string;
  maxChars?: number;
}): Promise<
  | { ok: true; text: string }
  | { ok: false; error: string; reason: "missing_api_key" | "provider_error" | "empty" }
> {
  // The owner waits on this: a bounded wait and no hidden retries (SDK defaults are 10 minutes and 2 retries).
  const result = await text({ role: "assistant", instructions: params.instructions, input: params.input, timeoutMs: 30_000 });
  if (!result.ok) {
    if (result.reason === "unconfigured")
      return { ok: false, error: "AI nuk është konfiguruar (mungon OPENAI_API_KEY).", reason: "missing_api_key" };
    if (result.reason === "incomplete") return { ok: false, error: "AI nuk ktheu tekst. Provo përsëri.", reason: "empty" };
    console.error("[ai.complete]", result.reason);
    return { ok: false, error: "Gjenerimi dështoi. Provo përsëri pas pak.", reason: "provider_error" };
  }
  let value = result.text.replace(/^["'«»]|["'«»]$/g, "").trim();
  if (!value) return { ok: false, error: "AI nuk ktheu tekst. Provo përsëri.", reason: "empty" };
  const max = params.maxChars ?? 400;
  if (value.length > max) value = `${value.slice(0, max - 1).trimEnd()}…`;
  return { ok: true, text: value };
}
