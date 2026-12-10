import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { type Observation, type Snapshot } from "./contracts";
import { observationContext, observationHandles, observationInstructions, observationSchema, observationWithVisualSchema, parseObservation, resolveObservation } from "./observation";
import { takeVisualRequest } from "./observation-contract";
import { requestMessages, type Environment } from "./transition";
import { contractField, InterpretationUnavailable } from "./reading-failure";
import { forModel, type ConversationMessage } from "@/lib/workflows/guidance";
export { InterpretationUnavailable } from "./reading-failure";
type ObservationExtras = Parameters<typeof observationContext>[2];

export type Interpretation = {
  observation: Observation;
  model: string;
  responseId: string;
  elapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  /** Refs of offered references whose image the reading needs (only when the turn offered some). */
  needsVisual: string[];
};

/** Added to the instructions only on a turn that offers references the agent may ask to see. */
const VISUAL_INSTRUCTION = "\n\nSome references in businessContext.attachments.channelReferences have available=false and are listed in visualRequestable: their image can be read once on request. "
  + "Put a ref in needsVisual only when understanding what the customer wants depends on seeing that image (for example the customer points at it to choose, describe or personalise a product). "
  + "Otherwise leave needsVisual empty. While you ask to see it, do not start, fill or approve anything that depends on what it shows.";
/** No phrase fallback, no side effects, no historical response chain with hidden state. */
export async function interpretCustomer(input: {
  message: string;
  state: Snapshot;
  env: Environment;
  history: ConversationMessage[];
  deadline: number;
  businessContext?: { instructions: string };
  observationExtras?: ObservationExtras;
  /** References the reading may ask to see (ref and kind); absent or empty keeps the usual schema and instructions. */
  visualRequestable?: { ref: string; kind: string }[];
}): Promise<Interpretation> {
  const startedAt = Date.now();
  const remaining = input.deadline - startedAt;
  if (remaining < 1000) throw new InterpretationUnavailable("budget");
  if (!process.env.OPENAI_API_KEY?.trim()) throw new InterpretationUnavailable("configuration");
  const model = modelFor("customer");
  const handles = observationHandles(input.state, input.env);
  const offered = input.visualRequestable?.length ? input.visualRequestable : null;
  try {
    const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: Math.min(30000, Math.max(1000, remaining - 12000)), maxRetries: 0 }).responses.create({
      model, store: false, max_output_tokens: 3000,
      instructions: offered ? observationInstructions() + VISUAL_INSTRUCTION : observationInstructions(),
      input: JSON.stringify({ message: input.message, requestMessages: requestMessages(input.state, input.env.now),
        businessContext: input.businessContext, context: observationContext(input.state, input.env, input.observationExtras, handles),
        history: input.history.slice(-12).map(m => forModel(m)), ...(offered ? { visualRequestable: offered } : {}) }),
      text: { format: { type: "json_schema", name: "process_observation", strict: true, schema: offered ? observationWithVisualSchema : observationSchema } },
    });
    if (Date.now() > input.deadline) throw new InterpretationUnavailable("budget");
    if (response.status !== "completed" || !response.output_text) throw new InterpretationUnavailable("incomplete");
    let observation: Observation;
    let needsVisual: string[] = [];
    try {
      const { rest, refs } = offered ? takeVisualRequest(JSON.parse(response.output_text), offered.map(o => o.ref)) : { rest: JSON.parse(response.output_text), refs: [] };
      needsVisual = refs;
      observation = resolveObservation(parseObservation(rest), handles);
    }
    catch (error) { throw new InterpretationUnavailable("invalid_output", contractField((error as { path?: unknown } | null)?.path)); }
    return { observation, model: typeof response.model === "string" ? response.model : model, responseId: response.id, elapsedMs: Date.now() - startedAt,
      inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0, needsVisual };
  } catch (error) {
    if (error instanceof InterpretationUnavailable) throw error;
    throw new InterpretationUnavailable("provider");
  }
}
