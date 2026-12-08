import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { ModelCall } from "@/lib/benchmark/observation";
import type { ReplayCall } from "@/lib/benchmark/scenario";
import type { ModelMode } from "@/lib/benchmark/taxonomy";
import { roleOf } from "@/lib/ai/model-roles";
import { resolvePath } from "@/lib/benchmark/checks";
import { recordCall, reserveCall } from "../ledger";

/**
 * The model side of a benchmark turn. Production code builds its OpenAI client as always; in the benchmark host
 * that client sends through this transport, which either answers from the scenario's recorded outputs (replay), or
 * calls the real model chosen for the run (live, record) and measures it. Nothing is metered to a business.
 */
export type TransportScope = {
  mode: ModelMode;
  /** The model for each role in a live run; the placeholder role names are rewritten to these. */
  models: Record<"customer" | "assistant" | "utility", string>;
  /** Recorded answers still to give, in order. */
  replay: ReplayCall[];
  /** What a record run captured, to store as the scenario's replay. */
  recorded: ReplayCall[];
  calls: ModelCall[];
  maxCalls: number;
  /** A transport failure production code may have wrapped or swallowed; the runner reports it as the turn's error. */
  failure?: Error;
  stages?: string[];
  diagnostic?: { stage: string; value: unknown }[];
  /** For authoring only: the request bodies production code sent, to label replay answers against real ids. */
  inspect?: unknown[];
  /** The real fetch; absent in replay, so a replay can never reach the network. */
  network?: typeof fetch;
};

const storage = new AsyncLocalStorage<TransportScope>();
export function withTransport<T>(scope: TransportScope, run: () => Promise<T>): Promise<T> { return storage.run(scope, run); }
export function currentTransport(): TransportScope | undefined { return storage.getStore(); }

export class ReplayMismatch extends Error {
  constructor(readonly expected: string | null, readonly requested: string) { super(`replay_mismatch: expected ${expected ?? "no more calls"}, got ${requested}`); }
}
export class CallBudgetExceeded extends Error { constructor() { super("model_call_budget_exceeded"); } }

type Body = { instructions?: string; max_output_tokens?: number; temperature?: number; top_p?: number; reasoning?: { effort?: string }; model?: unknown; text?: { format?: { name?: unknown } }; input?: unknown };
const bodyOf = (init?: RequestInit): Body => { try { return typeof init?.body === "string" ? JSON.parse(init.body) as Body : {}; } catch { return {}; } };
const pathOf = (input: RequestInfo | URL) => new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;

/**
 * Ids the production code makes at run time (a wait, a target, an instance) cannot be written into a recording.
 * A recorded string "{{req:<path>}}", as a value or a key, is replaced by what that path holds in the request
 * (its body, with `input` parsed); the path grammar is the checks' one. Nothing here reads meaning.
 */
export function resolveRequestRefs(output: unknown, request: unknown): unknown {
  const swap = (text: string) => {
    const ref = /^\{\{req:(.+)\}\}$/.exec(text);
    if (!ref) return text;
    const found = resolvePath(request, ref[1]);
    if (typeof found === "symbol" || found === undefined) throw new ReplayMismatch(`a request value at ${ref[1]}`, "none");
    return found;
  };
  if (typeof output === "string") return swap(output);
  if (Array.isArray(output)) return output.map(item => resolveRequestRefs(item, request));
  if (output && typeof output === "object")
    return Object.fromEntries(Object.entries(output).map(([key, value]) => [String(swap(key)), resolveRequestRefs(value, request)]));
  return output;
}

function replayResponse(path: string, call: ReplayCall, model: string): Response {
  const usage = call.usage ?? { input: 0, output: 0, cached: 0 };
  const body = path.endsWith("/embeddings")
    ? { object: "list", model, data: (call.output as number[][]).map((embedding, index) => ({ object: "embedding", index, embedding })), usage: { prompt_tokens: usage.input, total_tokens: usage.input } }
    : { id: `replay_${Math.random().toString(36).slice(2)}`, object: "response", created_at: 0, status: "completed", model, error: null, incomplete_details: null,
      output: [{ id: "msg_replay", type: "message", role: "assistant", status: "completed",
        content: [{ type: "output_text", annotations: [], text: typeof call.output === "string" ? call.output : JSON.stringify(call.output) }] }],
      usage: { input_tokens: usage.input, output_tokens: usage.output, total_tokens: usage.input + usage.output, input_tokens_details: { cached_tokens: usage.cached }, output_tokens_details: { reasoning_tokens: 0 } } };
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

/** The fetch the benchmark host gives every OpenAI client. */
export const benchmarkFetch: typeof fetch = async (input, init) => {
  const scope = currentTransport();
  if (!scope) throw new Error("benchmark_transport_missing");
  const path = pathOf(input);
  const body = bodyOf(init);
  const format = path.endsWith("/embeddings") ? "embedding" : typeof body.text?.format?.name === "string" ? body.text.format.name : "text";
  const role = roleOf(body.model) ?? "unknown";
  if (scope.calls.length >= scope.maxCalls) throw scope.failure = new CallBudgetExceeded();
  scope.inspect?.push({ format, body });
  const configuration = {
    instructionHash: typeof body.instructions === "string" ? createHash("sha256").update(body.instructions).digest("hex") : null,
    maxOutputTokens: body.max_output_tokens ?? null, temperature: body.temperature ?? null,
    topP: body.top_p ?? null, reasoningEffort: body.reasoning?.effort ?? null,
  };
  const started = performance.now();
  if (scope.mode === "replay") {
    const next = scope.replay[0];
    if (!next || next.format !== format) throw scope.failure = new ReplayMismatch(next?.format ?? null, format);
    scope.replay.shift();
    let parsedInput: unknown = body.input;
    try { if (typeof body.input === "string") parsedInput = JSON.parse(body.input); } catch { /* not JSON: kept as text */ }
    let output: unknown;
    try { output = resolveRequestRefs(next.output, { ...body, input: parsedInput }); } catch (error) { throw scope.failure = error as Error; }
    const response = replayResponse(path, { ...next, output }, "replay");
    scope.calls.push({ format, role, model: "replay", latencyMs: 0, inputTokens: next.usage?.input ?? 0, outputTokens: next.usage?.output ?? 0, cachedTokens: next.usage?.cached ?? 0, ok: true, replayed: true, configuration });
    return response;
  }
  if (!scope.network) throw new Error("benchmark_live_without_network");
  const model = role === "unknown" ? String(body.model ?? "") : scope.models[role];
  const sent = init?.body && typeof init.body === "string" ? { ...init, body: JSON.stringify({ ...body, model }) } : init;
  // The research ledger refuses a call that could pass a cumulative cap, before anything is sent (no-op without AIB_LEDGER).
  try { reserveCall(model, body); } catch (error) { throw scope.failure = error as Error; }
  let response: Response;
  try { response = await scope.network(input, sent); }
  catch (error) {
    scope.calls.push({ format, role, model, latencyMs: performance.now() - started, inputTokens: 0, outputTokens: 0, cachedTokens: 0, ok: false, replayed: false, configuration });
    recordCall({ model, format, ok: false, inputTokens: 0, cachedTokens: 0, outputTokens: 0 });
    throw error;
  }
  const latencyMs = performance.now() - started;
  const json = await response.clone().json().catch(() => null) as { model?: string; usage?: Record<string, unknown>; output?: { content?: { text?: string }[] }[]; data?: { embedding: number[] }[] } | null;
  const usage = json?.usage ?? {};
  const inputTokens = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  const cachedTokens = Number((usage.input_tokens_details as { cached_tokens?: number } | undefined)?.cached_tokens ?? 0);
  scope.calls.push({ format, role, model: json?.model ?? model, latencyMs, inputTokens, outputTokens, cachedTokens, ok: response.ok, replayed: false, configuration });
  recordCall({ model: json?.model ?? model, format, ok: response.ok, inputTokens, cachedTokens, outputTokens });
  if (scope.mode === "record" && response.ok && json) {
    const text = json.output?.flatMap(item => item.content ?? []).map(part => part.text ?? "").join("") ?? "";
    const output = format === "embedding" ? json.data?.map(item => item.embedding) ?? [] : format === "text" ? text : (() => { try { return JSON.parse(text) as unknown; } catch { return text; } })();
    scope.recorded.push({ format, output, usage: { input: inputTokens, output: outputTokens, cached: cachedTokens } });
  }
  return response;
};
