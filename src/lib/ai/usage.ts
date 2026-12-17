import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { createServiceSupabase } from "@/lib/supabase/service";
import { roleOf, type ModelRole } from "@/lib/ai/model-roles";
import { currentExecution } from "@/lib/runtime/execution-context";
import { effectiveModel, requestModel, rewriteRequestModel } from "./model-choice";

/**
 * A check on each OpenAI request before it is sent (a budget reservation). It throws to refuse the request; what it
 * returns is told how the request ended: its measured usage, "rejected" (an error response, nothing generated) or
 * "no_response" (it may have been billed without an answer).
 */
export type RequestGuard = (request: { body: string }) => Promise<(end: Usage | "rejected" | "no_response") => Promise<void>>;
/** guard/pending: present only inside guardAiRequests. */
type Scope = { businessId?: string; pending?: Promise<unknown>[]; guard?: RequestGuard; label?: UsageLabel };

/**
 * What a request served (usage attribution): the agent and the capability code (workload), named by the server entry
 * point that runs the work (tracking/ai-workload.ts), never inferred from the model role or the request. Absent: the
 * request is counted as unknown.
 */
export type UsageLabel = { agent: "customer" | "assistant" | "system"; workload: string };
const scope = new AsyncLocalStorage<Scope>();

/** Attributes every OpenAI request made while `work` runs to `businessId`.
 * Without an id the enclosing attribution is kept until `attributeAiUsage` names the business. */
export function withAiUsage<T>(businessId: string | undefined, work: () => T): T {
  // A nested scope keeps an enclosing measurement, so a call made through the Model Port is still counted.
  return scope.run({ ...scope.getStore(), businessId: businessId ?? aiUsageBusiness() }, work);
}

/**
 * Runs `work` attributed to `businessId` with `guard` asked before every OpenAI request it makes, and returns once
 * each request's ending has been reported to the guard. Nested Model Port calls keep the guard.
 */
export async function guardAiRequests<T>(businessId: string, guard: RequestGuard, work: () => Promise<T>): Promise<T> {
  const store: Scope = { businessId, pending: [], guard };
  try { return await scope.run(store, work); }
  finally { await Promise.allSettled(store.pending!); }
}

/** Labels the requests `work` makes (agent, workload); an inner label replaces an outer one for its own work only. */
export function withAiUsageLabel<T>(label: UsageLabel, work: () => T): T {
  return scope.run({ ...scope.getStore(), label }, work);
}

export function aiUsageLabel(): UsageLabel | undefined {
  return scope.getStore()?.label;
}

/** Names the business once an entry point has authorized it, for the rest of the current scope. */
export function attributeAiUsage(businessId: string) {
  const store = scope.getStore();
  if (store) store.businessId = businessId;
}

/** Opens a metering scope for a request; `requireBusinessAccess` names the business inside it. */
export function meteredRoute<A extends unknown[], R>(handler: (...args: A) => Promise<R>) {
  return (...args: A) => withAiUsage(undefined, () => handler(...args));
}

export function aiUsageBusiness() {
  return scope.getStore()?.businessId;
}

/** cached: the part of input OpenAI read from its prompt cache (billed lower); never more than input. */
export type Usage = { model: string; input: number; output: number; cached: number };
const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** Reads the usage block shared by Responses, Chat Completions, Embeddings and Audio. */
export function usageFrom(body: unknown): Usage {
  const value = (body && typeof body === "object" ? body : {}) as {
    model?: unknown;
    usage?: Record<string, unknown>;
  };
  const usage = value.usage ?? {};
  const input = count(usage.input_tokens) || count(usage.prompt_tokens);
  const output = count(usage.output_tokens) || count(usage.completion_tokens);
  const details = (usage.input_tokens_details ?? usage.prompt_tokens_details) as Record<string, unknown> | undefined;
  return {
    model: typeof value.model === "string" ? value.model : "unknown",
    input,
    output: output || Math.max(count(usage.total_tokens) - input, 0),
    cached: Math.min(count(details?.cached_tokens), input),
  };
}

/** The attribution of one request, from the scope and the server's execution context only. */
export type Attribution = { agent: UsageLabel["agent"] | "unknown"; role: ModelRole | "none"; workload: string; execution: "live" | "isolated" };

/** Until when record_ai_usage_attributed is known to be missing (the migration not yet applied): totals only. */
let attributedMissingUntil = 0;
const MISSING_RECHECK_MS = 10 * 60_000;
/** PostgREST: the function is not in its schema cache. */
const missingFunction = (error: { code?: string; message?: string }) => error.code === "PGRST202" || /could not find the function/i.test(error.message ?? "");

async function record(businessId: string, response: Response, path: string, attribution: Attribution): Promise<Usage> {
  let body: unknown = null;
  if (response.headers.get("content-type")?.includes("application/json"))
    body = await response.json().catch(() => null);
  else await response.body?.cancel().catch(() => undefined);
  const usage = usageFrom(body);
  const totals = { p_business: businessId, p_model: usage.model, p_input: usage.input, p_output: usage.output, p_cached: usage.cached };
  const db = createServiceSupabase();
  // One statement adds to the totals and to the attributed row together; where it does not exist yet, the totals alone.
  if (Date.now() >= attributedMissingUntil) {
    const { error } = await db.rpc("record_ai_usage_attributed", { ...totals, p_agent: attribution.agent, p_role: attribution.role,
      p_workload: attribution.workload, p_execution: attribution.execution });
    if (!error) return usage;
    if (!missingFunction(error)) { console.error("[ai.usage] not recorded", path, error.message); return usage; }
    attributedMissingUntil = Date.now() + MISSING_RECHECK_MS;
  }
  const { error } = await db.rpc("record_ai_usage", totals);
  if (error) console.error("[ai.usage] not recorded", path, error.message);
  return usage;
}

/** Counts successful OpenAI requests without delaying or failing the caller. */
export function meteredFetch(inner: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    // A placeholder model names the kind of work; the business's model group decides the model.
    const role = roleOf(requestModel(init));
    const label = scope.getStore()?.label;
    const attribution: Attribution = { agent: label?.agent ?? "unknown", role: role ?? "none", workload: label?.workload ?? "unknown", execution: currentExecution().kind };
    if (role) init = rewriteRequestModel(init, await effectiveModel(aiUsageBusiness(), role));
    const store = scope.getStore();
    // Refused here, the request is never sent; the guard sees the body as it will leave, with the chosen model.
    const ended = store?.guard ? await store.guard({ body: typeof init?.body === "string" ? init.body : "" }) : null;
    const report = (end: Parameters<NonNullable<typeof ended>>[0]) => { if (ended) store!.pending!.push(ended(end).catch(() => undefined)); };
    let response: Response;
    try { response = await inner(input, init); }
    catch (error) { report("no_response"); throw error; }
    if (!response.ok) { report("rejected"); return response; }
    const path = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    ).pathname;
    const businessId = aiUsageBusiness();
    if (!businessId) {
      console.warn("[ai.usage] request without business", path);
      report("no_response");
      return response;
    }
    const pending = record(businessId, response.clone(), path, attribution).then(
      (usage) => { if (ended) return ended(usage).catch(() => undefined); },
      (error) => {
        console.error("[ai.usage] not recorded", path, error instanceof Error ? error.message : error);
        if (ended) return ended("no_response").catch(() => undefined);
      },
    );
    store?.pending?.push(pending);
    try {
      after(pending);
    } catch {
      // Outside a request (scripts, tests) the promise simply completes on its own.
    }
    return response;
  };
}
