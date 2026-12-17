import { createHash } from "node:crypto";

/**
 * One planner model call as the planning log records it (`[assistant.planning]` calls): codes and numbers only, never the
 * prompt, the schema, the answer or anything of the business. The fingerprints are short hashes that tell whether two
 * calls sent the same instructions or the same response schema (the prefix a provider may cache), not what they said.
 *
 * Token fields are what the provider reported for this call; null when it reported nothing (a call that threw, or a
 * response without that usage field): unknown, never zero. The turn's sums (planning.usage, turn-timing) keep their
 * existing meaning, where a missing field adds nothing; `reconcilePlannerCalls` checks the two agree.
 */
export type PlannerCallStatus = "completed" | "incomplete" | "failed";
export type PlannerCall = {
  attempt: number;
  /** Wall time of the provider call itself (monotonic clock). */
  ms: number;
  /** The model the provider says answered (response.model); null when it did not say or the call threw. */
  model: string | null;
  status: PlannerCallStatus;
  /** sha256 prefixes of the serialized response schema and of the instructions sent. */
  schema: string;
  instructions: string;
  /** The cache settings sent with the call: none today (no prompt_cache_key, provider-default retention). */
  cache: { key: boolean; retention: string };
  input: number | null; cached: number | null; output: number | null; reasoning: number | null;
};
export type PlannerUsageSums = { calls: number; input: number; output: number; cached: number; reasoning: number };
const TOKEN_FIELDS = ["input", "cached", "output", "reasoning"] as const;

/** The cache settings the planner sends today; recorded with every call so a later change is visible in the log. */
export const PLANNER_CACHE_SETTINGS = { key: false, retention: "provider_default" } as const;

export const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 12);

const tokens = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

/** The usage one Responses API answer reported, field by field; null where it reported nothing. */
export function callUsage(usage: unknown): Pick<PlannerCall, "input" | "cached" | "output" | "reasoning"> {
  const u = (usage && typeof usage === "object" ? usage : {}) as { input_tokens?: unknown; output_tokens?: unknown;
    input_tokens_details?: { cached_tokens?: unknown } | null; output_tokens_details?: { reasoning_tokens?: unknown } | null };
  return { input: tokens(u.input_tokens), cached: tokens(u.input_tokens_details?.cached_tokens),
    output: tokens(u.output_tokens), reasoning: tokens(u.output_tokens_details?.reasoning_tokens) };
}

/** A model id as a code (letters, digits, . _ : -), or null: never free text from a response. */
export const modelId = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(value) ? value : null;

/**
 * Whether the per-call records add up to the turn's sums: calls that returned a response equal usage.calls, and each
 * field's known values sum to the turn's figure. `unknown` counts, per field, the returned calls that did not report it.
 */
export function reconcilePlannerCalls(calls: readonly PlannerCall[], usage: PlannerUsageSums) {
  const returned = calls.filter(c => c.status !== "failed");
  const unknown = Object.fromEntries(TOKEN_FIELDS.map(f => [f, returned.filter(c => c[f] === null).length])) as Record<typeof TOKEN_FIELDS[number], number>;
  const sums = Object.fromEntries(TOKEN_FIELDS.map(f => [f, returned.reduce((sum, c) => sum + (c[f] ?? 0), 0)])) as Record<typeof TOKEN_FIELDS[number], number>;
  const ok = returned.length === usage.calls && TOKEN_FIELDS.every(f => sums[f] === usage[f]);
  return { ok, failed: calls.length - returned.length, unknown };
}

/**
 * Fills one call's record from what was sent and, once it returned, what came back. Never throws: telemetry cannot fail
 * or change a planner call. Called in the call's finally (duration, fingerprints) and again with the response.
 */
export function recordCall(call: PlannerCall, sent: { instructions?: unknown; text?: unknown } | undefined, begun: number,
  response?: { usage?: unknown; model?: unknown; status?: unknown }) {
  try {
    if (!response) {
      call.ms = begun ? Math.round((performance.now() - begun) * 10) / 10 : 0;
      if (sent) {
        call.instructions = typeof sent.instructions === "string" ? fingerprint(sent.instructions) : "";
        call.schema = fingerprint(JSON.stringify((sent.text as { format?: { schema?: unknown } } | undefined)?.format?.schema ?? null));
      }
      return;
    }
    Object.assign(call, callUsage(response.usage), { model: modelId(response.model), status: response.status === "completed" ? "completed" : "incomplete" });
  } catch { /* the record stays as it was: unknown, never a failure of the call */ }
}
