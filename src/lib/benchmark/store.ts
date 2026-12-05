import { createServiceSupabase } from "@/lib/supabase/service";
import { isUniqueViolation, type DatabaseError } from "@/lib/supabase/errors";
import type { ScenarioAttempt } from "./observation";
import type { ReviewRecord } from "./review";
import type { RunMeta, RunResult } from "./run";
import { withCurrentTaxonomy, type Scorecard } from "./scorecard";
import type { ModelMode, Subsystem, Tier } from "./taxonomy";

/**
 * Persistence of the benchmark (migration 20261204200000_intelligence_benchmark.sql): runs with their scorecards,
 * attempts, human reviews, run requests and registered production failures. Platform data: only the service role
 * reaches it, and every caller checks the platform-admin role first. Until the migration is applied the tables are
 * absent and every read says so (BenchmarkStorageUnavailable) instead of showing an empty Lab.
 */
export class BenchmarkStorageUnavailable extends Error {
  constructor(public readonly code: "not_installed" | "read_failed" | "write_failed") { super(`benchmark_storage_${code}`); }
}
const missing = (error: DatabaseError) => error?.code === "42P01" || error?.code === "PGRST205";
function fail(error: DatabaseError, kind: "read_failed" | "write_failed"): never {
  throw new BenchmarkStorageUnavailable(missing(error) ? "not_installed" : kind);
}

export type RunSummary = Pick<RunMeta, "id" | "createdAt" | "tier" | "mode" | "gitCommit" | "gitDirty" | "models" | "judgeModel" | "promptHash" | "datasetVersion" | "datasetHash" | "repeats"> & {
  status: string; scorecard: Scorecard; gateFailures: string[];
  finishedAt?: string | null; requestId?: string | null; rubricVersion?: string; taxonomyVersion?: string; stopReason?: string;
};

/** Stores a finished run and its attempts. A run already stored is left as it is (the id is unique per run). */
export async function storeRun(run: RunResult, scorecard: Scorecard, gateFailures: string[], requestId?: string) {
  const db = createServiceSupabase();
  const m = run.meta;
  const { error } = await db.from("benchmark_runs").insert({ id: m.id, created_at: m.createdAt, finished_at: m.finishedAt, status: m.status, tier: m.tier, mode: m.mode,
    git_commit: m.gitCommit, git_dirty: m.gitDirty, models: m.models, judge_model: m.judgeModel, prompt_hash: m.promptHash, dataset_version: m.datasetVersion,
    dataset_hash: m.datasetHash, rubric_version: m.rubricVersion, taxonomy_version: m.taxonomyVersion, repeats: m.repeats, meta: m, scorecard,
    gate_failures: gateFailures, request_id: requestId ?? null });
  if (error && !isUniqueViolation(error)) fail(error, "write_failed");
  if (error) return { stored: false as const };
  for (let i = 0; i < run.attempts.length; i += 100) {
    const rows = run.attempts.slice(i, i + 100).map(a => ({ run_id: m.id, scenario_id: a.scenarioId, attempt: a.attempt, scenario_hash: a.scenarioHash,
      scenario_version: a.scenarioVersion, outcome: a.outcome, reason: a.reason ?? null, latency_ms: Math.round(a.latencyMs), cost_usd: a.costUsd,
      diagnoses: a.diagnoses, turns: a.turns }));
    const inserted = await db.from("benchmark_results").insert(rows);
    if (inserted.error) fail(inserted.error, "write_failed");
  }
  return { stored: true as const };
}

export async function listRuns(limit = 50): Promise<RunSummary[]> {
  const { data, error } = await createServiceSupabase().from("benchmark_runs")
    .select("id,created_at,finished_at,request_id,status,tier,mode,git_commit,git_dirty,models,judge_model,prompt_hash,dataset_version,dataset_hash,rubric_version,taxonomy_version,repeats,scorecard,gate_failures,stop_reason:meta->>stopReason")
    .order("created_at", { ascending: false }).limit(limit);
  if (error) fail(error, "read_failed");
  return (data ?? []).map(r => ({ id: r.id, createdAt: r.created_at, status: r.status, tier: r.tier, mode: r.mode, gitCommit: r.git_commit, gitDirty: r.git_dirty,
    finishedAt: r.finished_at, requestId: r.request_id, rubricVersion: r.rubric_version, taxonomyVersion: r.taxonomy_version, stopReason: r.stop_reason ?? undefined,
    models: r.models, judgeModel: r.judge_model, promptHash: r.prompt_hash, datasetVersion: r.dataset_version, datasetHash: r.dataset_hash, repeats: r.repeats,
    scorecard: withCurrentTaxonomy(r.scorecard as Scorecard), gateFailures: r.gate_failures as string[] }));
}

export type ScenarioOutcomeRow = Pick<ScenarioAttempt, "scenarioId" | "scenarioHash" | "attempt" | "outcome"> & { runId: string };

/** Compact history for the Lab catalog. The run list bounds the query; transcripts stay in the run detail. */
export async function listScenarioOutcomes(runIds: string[]): Promise<ScenarioOutcomeRow[]> {
  if (runIds.length === 0) return [];
  const db = createServiceSupabase();
  const rows: ScenarioOutcomeRow[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from("benchmark_results")
      .select("run_id,scenario_id,scenario_hash,attempt,outcome").in("run_id", runIds)
      .order("run_id").order("scenario_id").order("attempt").range(offset, offset + pageSize - 1);
    if (error) fail(error, "read_failed");
    rows.push(...(data ?? []).map(r => ({ runId: r.run_id, scenarioId: r.scenario_id, scenarioHash: r.scenario_hash,
      attempt: r.attempt, outcome: r.outcome as ScenarioAttempt["outcome"] })));
    if (!data || data.length < pageSize) return rows;
  }
}

/** One run with its attempts, optionally scoped to scenarios for the issue center. */
export async function loadRun(id: string, scenarioIds?: readonly string[]): Promise<{ run: RunResult; scorecard: Scorecard; gateFailures: string[] } | null> {
  const db = createServiceSupabase();
  const head = await db.from("benchmark_runs").select("meta,scorecard,gate_failures").eq("id", id).maybeSingle();
  if (head.error) fail(head.error, "read_failed");
  if (!head.data) return null;
  const attemptsQuery = db.from("benchmark_results").select("scenario_id,attempt,scenario_hash,scenario_version,outcome,reason,latency_ms,cost_usd,diagnoses,turns")
    .eq("run_id", id).order("scenario_id").order("attempt").limit(5000);
  const results = await (scenarioIds?.length ? attemptsQuery.in("scenario_id", scenarioIds) : attemptsQuery);
  if (results.error) fail(results.error, "read_failed");
  const attempts: ScenarioAttempt[] = (results.data ?? []).map(r => {
    const turns = r.turns as ScenarioAttempt["turns"];
    const calls = turns.flatMap(t => t.observation.modelCalls);
    return { scenarioId: r.scenario_id, attempt: r.attempt, scenarioHash: r.scenario_hash, scenarioVersion: r.scenario_version, outcome: r.outcome, ...(r.reason ? { reason: r.reason } : {}),
      latencyMs: r.latency_ms, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), diagnoses: r.diagnoses, turns, startedAt: "",
      inputTokens: calls.reduce((s, c) => s + c.inputTokens, 0), outputTokens: calls.reduce((s, c) => s + c.outputTokens, 0), cachedTokens: calls.reduce((s, c) => s + c.cachedTokens, 0) } as ScenarioAttempt;
  });
  return { run: { meta: head.data.meta as RunMeta, attempts }, scorecard: withCurrentTaxonomy(head.data.scorecard as Scorecard), gateFailures: head.data.gate_failures as string[] };
}

/** A person's own outcome for a judged requirement; one per reviewer and requirement (a second one replaces nothing). */
export async function saveReview(review: Omit<ReviewRecord, "contract" | "reviewer" | "at">, reviewer: string) {
  const { error } = await createServiceSupabase().from("benchmark_reviews").insert({ run_id: review.runId, scenario_id: review.scenarioId, scenario_hash: review.scenarioHash,
    attempt: review.attempt, turn: review.turn, requirement_id: review.requirementId, outcome: review.outcome, reviewer, note: review.note ?? null });
  if (error && isUniqueViolation(error)) return { saved: false as const, reason: "already_reviewed" as const };
  if (error) fail(error, "write_failed");
  return { saved: true as const };
}

export async function listReviews(): Promise<ReviewRecord[]> {
  const { data, error } = await createServiceSupabase().from("benchmark_reviews")
    .select("run_id,scenario_id,scenario_hash,attempt,turn,requirement_id,outcome,reviewer,note,created_at").limit(10000);
  if (error) fail(error, "read_failed");
  return (data ?? []).map(r => ({ contract: "aib-review-1", runId: r.run_id, scenarioId: r.scenario_id, scenarioHash: r.scenario_hash, attempt: r.attempt, turn: r.turn,
    requirementId: r.requirement_id, outcome: r.outcome, reviewer: r.reviewer ?? "deleted", at: r.created_at, ...(r.note ? { note: r.note } : {}) }));
}

export type RunRequest = { id: string; tier: Tier; mode: ModelMode; filters: { subsystems?: Subsystem[]; ids?: string[] }; models: Record<string, string>;
  maxCostUsd: number | null; status: string; requestedBy: string | null; approvedBy: string | null; runId: string | null; errorCode: string | null; createdAt: string };

export async function listRunRequests(limit = 30): Promise<RunRequest[]> {
  const { data, error } = await createServiceSupabase().from("benchmark_run_requests")
    .select("id,tier,mode,filters,models,max_cost_usd,status,requested_by,approved_by,run_id,error_code,created_at").order("created_at", { ascending: false }).limit(limit);
  if (error) fail(error, "read_failed");
  return (data ?? []).map(r => ({ id: r.id, tier: r.tier, mode: r.mode, filters: r.filters, models: r.models, maxCostUsd: r.max_cost_usd === null ? null : Number(r.max_cost_usd),
    status: r.status, requestedBy: r.requested_by, approvedBy: r.approved_by, runId: r.run_id, errorCode: r.error_code, createdAt: r.created_at }));
}

/** Asks for a run. A replay run is ready at once; a paid run waits for another admin's approval. */
export async function requestRun(input: { tier: Tier; mode: ModelMode; subsystems: Subsystem[]; models: Record<string, string>; maxCostUsd: number | null }, userId: string) {
  if (input.mode !== "replay" && !(input.maxCostUsd && input.maxCostUsd > 0)) throw new Error("paid_run_needs_cost_limit");
  const { data, error } = await createServiceSupabase().from("benchmark_run_requests").insert({ requested_by: userId, tier: input.tier, mode: input.mode,
    filters: input.subsystems.length ? { subsystems: input.subsystems } : {}, models: input.mode === "replay" ? {} : input.models, max_cost_usd: input.maxCostUsd,
    status: input.mode === "replay" ? "approved" : "requested" }).select("id").single();
  if (error) fail(error, "write_failed");
  return data.id as string;
}

/** Approves a waiting paid run; the database also refuses an approval by the person who asked. */
export async function approveRunRequest(id: string, userId: string) {
  const db = createServiceSupabase();
  const current = await db.from("benchmark_run_requests").select("requested_by,status").eq("id", id).maybeSingle();
  if (current.error) fail(current.error, "read_failed");
  if (!current.data || current.data.status !== "requested") return { approved: false as const, reason: "not_waiting" as const };
  if (current.data.requested_by === userId) return { approved: false as const, reason: "same_person" as const };
  const { data, error } = await db.from("benchmark_run_requests").update({ status: "approved", approved_by: userId, approved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id).eq("status", "requested").select("id");
  if (error) fail(error, "write_failed");
  return data?.length ? { approved: true as const } : { approved: false as const, reason: "not_waiting" as const };
}

export async function cancelRunRequest(id: string) {
  const { error } = await createServiceSupabase().from("benchmark_run_requests").update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id).in("status", ["requested", "approved"]);
  if (error) fail(error, "write_failed");
}

/** The benchmark command line marks the request it executes: running, then completed with its run, or failed with a code. */
export async function markRunRequest(id: string, update: { status: "running" } | { status: "completed"; runId: string } | { status: "failed"; errorCode: string }) {
  const { error } = await createServiceSupabase().from("benchmark_run_requests").update({ status: update.status, updated_at: new Date().toISOString(),
    ...("runId" in update ? { run_id: update.runId } : {}), ...("errorCode" in update ? { error_code: update.errorCode.slice(0, 80) } : {}) })
    .eq("id", id).in("status", update.status === "running" ? ["approved"] : ["running"]);
  if (error) fail(error, "write_failed");
}

export type FailureCase = { id: string; subsystem: Subsystem; status: string; failureCode: string | null; description: string; messages: { from: string; text: string }[];
  redactions: Record<string, number>; scenarioId: string | null; createdAt: string };

/** Registers a production failure for the benchmark: only the anonymized conversation is stored. */
export async function registerFailureCase(input: { subsystem: Subsystem; failureCode: string | null; description: string; messages: { from: string; text: string }[];
  redactions: Record<string, number>; businessId: string | null }, userId: string) {
  const { data, error } = await createServiceSupabase().from("benchmark_failure_cases").insert({ subsystem: input.subsystem, failure_code: input.failureCode,
    description: input.description, anonymized: input.messages, redactions: input.redactions, business_id: input.businessId, registered_by: userId }).select("id").single();
  if (error) fail(error, "write_failed");
  return data.id as string;
}

export async function listFailureCases(limit = 50): Promise<FailureCase[]> {
  const { data, error } = await createServiceSupabase().from("benchmark_failure_cases")
    .select("id,subsystem,status,failure_code,description,anonymized,redactions,scenario_id,created_at").order("created_at", { ascending: false }).limit(limit);
  if (error) fail(error, "read_failed");
  return (data ?? []).map(r => ({ id: r.id, subsystem: r.subsystem, status: r.status, failureCode: r.failure_code, description: r.description,
    messages: r.anonymized as FailureCase["messages"], redactions: r.redactions as Record<string, number>, scenarioId: r.scenario_id, createdAt: r.created_at }));
}

/** A person's decision on a registered case: a scenario was written for it (with its id), or it is rejected. */
export async function reviewFailureCase(id: string, decision: { status: "scenario_drafted" | "accepted" | "rejected"; scenarioId?: string }, userId: string) {
  const { error } = await createServiceSupabase().from("benchmark_failure_cases").update({ status: decision.status, scenario_id: decision.scenarioId ?? null,
    reviewed_by: userId, reviewed_at: new Date().toISOString() }).eq("id", id);
  if (error) fail(error, "write_failed");
}
