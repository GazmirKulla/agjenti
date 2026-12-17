import { withAiUsage } from "@/lib/ai/usage";
import OpenAI, { APIConnectionTimeoutError, APIUserAbortError } from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { prompt } from "@/lib/ai/prompts/files";
import { recordSystem } from "@/lib/tracking/system-events";
import { failureCode } from "@/lib/tracking/failure";

type Message = { role: string; content: string };

/** Why a generation gave no title, one code per cause so production telemetry can tell them apart. */
export type TitleFailure = "generation:unavailable" | "generation:timeout" | "generation:incomplete" | "generation:parse"
  | "generation:shape" | "evidence:index" | "evidence:quote" | "title:length";

class Failure extends Error { constructor(readonly reason: TitleFailure) { super(reason); } }

function failureOf(error: unknown): TitleFailure {
  if (error instanceof Failure) return error.reason;
  // The SDK's timeout and abort errors (the client's 5 s limit), or a platform timeout.
  if (error instanceof APIConnectionTimeoutError || error instanceof APIUserAbortError || failureCode(error) === "timeout") return "generation:timeout";
  return "generation:unavailable";
}

/**
 * The evidence index is the position in the array the model receives (`input`, both roles, zero-based), the same rule
 * the prompt states; it must name a user message whose text contains the quote exactly.
 * Display metadata only. Failure must never fail or replay a business action.
 * `ref`: the conversation, so each outcome is correlated with it (and repeated failures can be counted).
 */
export async function semanticConversationTitle(businessId: string, messages: Message[], ref?: string): Promise<string | null> {
  const where = { businessId, ...(ref ? { ref } : {}) };
  try {
    if (!process.env.OPENAI_API_KEY) throw new Failure("generation:unavailable");
    const input = messages.slice(-12).map(m => ({ role: m.role, content: m.content.slice(0, 6000) }));
    const response = await withAiUsage(businessId, () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 5000, maxRetries: 0 }).responses.create({
      model: modelFor("utility"), store: false, max_output_tokens: 300,
      instructions: prompt("asistenti/titulli-i-bisedes"), input: JSON.stringify(input),
      text: { format: { type: "json_schema", name: "conversation_title", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["title", "message", "quote"], properties: {
          title: { type: ["string", "null"] }, message: { type: "integer" }, quote: { type: "string" },
        },
      } } },
    }));
    if (response.status !== "completed") throw new Failure("generation:incomplete");
    let value: { title?: unknown; message?: unknown; quote?: unknown } | null;
    try { value = JSON.parse(response.output_text); } catch { throw new Failure("generation:parse"); }
    if (value?.title === null) {
      await recordSystem("assistant.conversation_title", "deferred", { ...where, reason: "topic:unclear" });
      return null;
    }
    if (!value || typeof value.title !== "string" || !value.title.trim() || !Number.isInteger(value.message) || typeof value.quote !== "string")
      throw new Failure("generation:shape");
    if (value.title.trim().length > 80) throw new Failure("title:length");
    const cited = input[value.message as number];
    if (cited?.role !== "user") throw new Failure("evidence:index");
    if (!value.quote.trim() || !cited.content.includes(value.quote)) throw new Failure("evidence:quote");
    return value.title.trim();
  } catch (error) {
    await recordSystem("assistant.conversation_title", "failed", { ...where, reason: failureOf(error) });
    return null;
  }
}
