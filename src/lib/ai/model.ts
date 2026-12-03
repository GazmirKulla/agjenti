import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import type { z } from "zod";
import OpenAI from "./openai";
import { modelFor, type ModelRole } from "./model-roles";
import { modelJsonSchema } from "./model-schema";
import { withAiUsage } from "./usage";

/**
 * The one way the app asks a model for something. A call names the kind of work (its role), the time the caller can
 * wait and, for a structured answer, the Zod contract; the port does the rest the same way everywhere: the strict
 * JSON schema, the request without hidden retries, the status check, parsing and validation, and usage metering.
 * A failure is a reason, never a thrown provider error: the caller decides what that failure means for its work.
 */
export type ModelFailure =
  /** No API key: nothing was sent. */
  | "unconfigured"
  /** The provider did not answer within the caller's time. */
  | "timeout"
  /** The provider refused or failed the request. */
  | "provider"
  /** The answer did not complete (or was empty). */
  | "incomplete"
  /** The answer did not parse or did not meet the contract. */
  | "invalid";

/** Request fields a call may set beyond the port's own (e.g. reasoning effort, the prompt cache key). */
type Extra = Omit<ResponseCreateParamsNonStreaming, "model" | "instructions" | "input" | "text" | "stream" | "max_output_tokens" | "store">;

type Call = {
  role: ModelRole;
  instructions: string;
  input: ResponseCreateParamsNonStreaming["input"];
  /** How long the caller can wait; the request is not retried. */
  timeoutMs: number;
  maxOutputTokens?: number;
  /** The business the usage is attributed to; without it the enclosing attribution applies. */
  businessId?: string;
  request?: Extra;
};

export type Structured<T> = { ok: true; value: T } | { ok: false; reason: ModelFailure };
export type Text = { ok: true; text: string } | { ok: false; reason: ModelFailure };

const schemas = new WeakMap<z.ZodType, Record<string, unknown>>();
function jsonSchema(schema: z.ZodType) {
  let json = schemas.get(schema);
  if (!json) schemas.set(schema, json = modelJsonSchema(schema));
  return json;
}

function failure(error: unknown): ModelFailure {
  // The SDK exposes its error classes on the client class; a test double of the SDK may not.
  const Timeout = (OpenAI as unknown as { APIConnectionTimeoutError?: new (...args: never[]) => Error }).APIConnectionTimeoutError;
  return typeof Timeout === "function" && error instanceof Timeout ? "timeout" : "provider";
}

async function respond(call: Call, text?: ResponseCreateParamsNonStreaming["text"]) {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: call.timeoutMs, maxRetries: 0 });
  return withAiUsage(call.businessId, () => client.responses.create({
    ...call.request, model: modelFor(call.role), store: false, instructions: call.instructions, input: call.input,
    ...(call.maxOutputTokens ? { max_output_tokens: call.maxOutputTokens } : {}), ...(text ? { text } : {}),
  }));
}

/** An answer that fills the contract: the value as the contract parsed it, or why there is none. */
export async function structured<S extends z.ZodType>(call: Call & { name: string; schema: S }): Promise<Structured<z.output<S>>> {
  if (!process.env.OPENAI_API_KEY?.trim()) return { ok: false, reason: "unconfigured" };
  let response;
  try { response = await respond(call, { format: { type: "json_schema", name: call.name, strict: true, schema: jsonSchema(call.schema) } }); }
  catch (error) { return { ok: false, reason: failure(error) }; }
  if (response.status !== "completed" || !response.output_text) return { ok: false, reason: "incomplete" };
  let raw: unknown;
  try { raw = JSON.parse(response.output_text); } catch { return { ok: false, reason: "invalid" }; }
  const read = call.schema.safeParse(raw);
  return read.success ? { ok: true, value: read.data } : { ok: false, reason: "invalid" };
}

/** Free text, trimmed. A text that stopped at the output limit is still returned; only an empty one fails. */
export async function text(call: Call): Promise<Text> {
  if (!process.env.OPENAI_API_KEY?.trim()) return { ok: false, reason: "unconfigured" };
  let response;
  try { response = await respond(call); }
  catch (error) { return { ok: false, reason: failure(error) }; }
  const value = response.output_text?.trim() ?? "";
  return value ? { ok: true, text: value } : { ok: false, reason: "incomplete" };
}
