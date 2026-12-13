import { z } from "zod";
import { effectiveModel } from "@/lib/ai/model-choice";
import { priceOf } from "@/lib/ai/pricing";
import { createServiceSupabase } from "@/lib/supabase/service";
import type { DatabaseError } from "@/lib/supabase/errors";
import { recordCompleted, recordStepFailed, recordSystem } from "@/lib/tracking/system-events";
import { buildScenarios, type Group } from "./scenarios";
import { AFFECTS_AGENT, NOT_COPIED, SnapshotRefused, TABLES, buildSnapshot, differences, snapshotHash, type Difference, type Rows, type Snapshot } from "./snapshot";

/**
 * Tests of a business's agent (migration 20261223120000_agent_testing.sql). Platform data: every caller checks the
 * platform-admin role, or the runner's token, first. This side keeps the approved configuration, the requests and the
 * results; the conversations themselves take place in the runner's own environment, never here.
 */
export class AgentTestUnavailable extends Error {
  constructor(public readonly code: "not_installed" | "failed", database?: string | null) { super(`agent_test_storage_${code}${database ? `: ${database}` : ""}`); }
}
const absent = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
function fail(error: DatabaseError): never { throw new AgentTestUnavailable(absent.has(error?.code ?? "") ? "not_installed" : "failed", error?.code); }

export const MAX_OWN_USD = 1, DAILY_USD = 5;
const CAPABILITY = "system.agent_test";

export type SnapshotHead = { id: string; hash: string; createdAt: string; approvedAt: string | null };
const head = (r: { id: string; content_hash: string; created_at: string; approved_at: string | null }): SnapshotHead => ({ id: r.id, hash: r.content_hash, createdAt: r.created_at, approvedAt: r.approved_at });

/** Reads the business's configuration, sanitises it and keeps the copy for a person to read. The same content is kept once. */
export async function readConfiguration(businessId: string, userId: string): Promise<{ ok: true; id: string } | { ok: false; code: string; at: string[] }> {
  const db = createServiceSupabase();
  const { data, error } = await db.rpc("agent_test_configuration", { p_business: businessId, p_tables: Object.keys(TABLES), p_counted: Object.keys(AFFECTS_AGENT) });
  if (error) fail(error);
  const source = data as { rows: Rows; columns: Record<string, string[]>; notCopied: Record<string, number>; businessTables: string[] };
  const [customer, assistant, utility] = await Promise.all((["customer", "assistant", "utility"] as const).map(role => effectiveModel(businessId, role)));
  // A test has a cost limit, so it cannot use a model whose price is not known; another model would be another agent.
  if (!priceOf(customer)) return { ok: false, code: "model_unpriced", at: [customer] };
  let snapshot: Snapshot;
  try {
    const decided = new Set([...Object.keys(TABLES), ...Object.values(NOT_COPIED).flat()]);
    const undecided = source.businessTables.filter(name => !decided.has(name));
    if (undecided.length) throw new SnapshotRefused("undecided_table", undecided);
    snapshot = buildSnapshot(businessId, source.rows, source.columns, source.notCopied, { customer, assistant, utility });
  } catch (refusal) {
    // Names of columns and places only; the value that stopped the copy is never repeated.
    if (!(refusal instanceof SnapshotRefused)) throw refusal;
    await recordSystem(CAPABILITY, "step_failed", { businessId, reason: `snapshot:${refusal.code}` });
    return { ok: false, code: refusal.code, at: refusal.at.slice(0, 5) };
  }
  const saved = await db.from("agent_test_snapshots").upsert({ business_id: businessId, content_hash: snapshot.hash, content: snapshot, created_by: userId, created_at: new Date().toISOString() }, { onConflict: "business_id,content_hash" }).select("id").single();
  if (saved.error) fail(saved.error);
  return { ok: true, id: saved.data.id };
}

export async function latestSnapshot(businessId: string): Promise<(SnapshotHead & { content: Snapshot }) | null> {
  const { data, error } = await createServiceSupabase().from("agent_test_snapshots").select("id,content_hash,created_at,approved_at,content").eq("business_id", businessId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) fail(error);
  return data ? { ...head(data), content: data.content as Snapshot } : null;
}

/**
 * What a person approves is the texts, which are sent to the model. A copy without a new text (a price or a stock
 * changed) keeps that approval, in the name of the person who starts the test.
 */
export async function keepApproval(businessId: string, id: string, userId: string): Promise<boolean> {
  const db = createServiceSupabase();
  const fresh = await db.from("agent_test_snapshots").select("content_hash,approved_at,content").eq("id", id).single();
  if (fresh.error) fail(fresh.error);
  if (fresh.data.approved_at) return true;
  const last = await db.from("agent_test_snapshots").select("content").eq("business_id", businessId).not("approved_at", "is", null).order("approved_at", { ascending: false }).limit(1).maybeSingle();
  if (last.error) fail(last.error);
  if (!last.data) return false;
  const known = new Set((last.data.content as Snapshot).freeText.map(item => item.text));
  if (!(fresh.data.content as Snapshot).freeText.every(item => known.has(item.text))) return false;
  return approveSnapshot(id, fresh.data.content_hash, userId);
}

/** The hash is the one the person had on the page: content that changed in between is not approved. */
export async function approveSnapshot(id: string, hash: string, userId: string) {
  const db = createServiceSupabase();
  const { data, error } = await db.from("agent_test_snapshots").select("content").eq("id", id).eq("content_hash", hash).maybeSingle();
  if (error) fail(error);
  if (!data || snapshotHash(data.content as Snapshot) !== hash) return false;
  const saved = await db.from("agent_test_snapshots").update({ approved_by: userId, approved_at: new Date().toISOString() }).eq("id", id).eq("content_hash", hash);
  if (saved.error) fail(saved.error);
  return true;
}

export type TestStatus = "awaiting_approval" | "queued" | "running" | "completed" | "failed" | "cancelled";
export type TestRun = { id: string; businessId: string; business: string; status: TestStatus; scenarioIds: string[]; maxCostUsd: number; costUsd: number | null; errorCode: string | null; cancelRequested: boolean;
  requestedBy: string | null; runnerCommit: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; results: { action: string; conversation: string; costUsd: number }[] };
const RUN = "id,business_id,status,scenario_ids,max_cost_usd,cost_usd,error_code,cancel_requested,requested_by,runner_commit,created_at,started_at,finished_at,businesses(name),agent_test_results(action_outcome,conversation_outcome,cost_usd)";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated types do not cover this schema
const run = (r: any): TestRun => ({ id: r.id, businessId: r.business_id, business: r.businesses?.name ?? "—", status: r.status, scenarioIds: r.scenario_ids, maxCostUsd: Number(r.max_cost_usd), costUsd: r.cost_usd === null ? null : Number(r.cost_usd),
  errorCode: r.error_code, cancelRequested: r.cancel_requested, requestedBy: r.requested_by, runnerCommit: r.runner_commit, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
  results: r.agent_test_results.map((x: { action_outcome: string; conversation_outcome: string; cost_usd: string }) => ({ action: x.action_outcome, conversation: x.conversation_outcome, costUsd: Number(x.cost_usd) })) });

export async function listTests(limit = 30): Promise<TestRun[]> {
  const { data, error } = await createServiceSupabase().from("agent_test_runs").select(RUN).order("created_at", { ascending: false }).limit(limit);
  if (error) fail(error);
  return (data ?? []).map(run);
}

const transcript = z.array(z.object({ from: z.enum(["customer", "agent"]), text: z.string().max(8000) })).max(80);
/** A conversation that is taking place: whom it waits for now, and what was said so far. */
export const liveContract = z.array(z.object({ scenarioId: z.string().max(80), waitsFor: z.enum(["customer", "agent", "judge"]), transcript })).max(5);
export type LiveConversation = z.infer<typeof liveContract>[number];
const money = z.number().nullable(), short = z.string().max(200).nullable(), at = z.string().max(40);
/** What the agent left in the test's own database, kept because that database is destroyed with the test. */
const createdContract = z.object({
  timezone: z.string().max(60),
  orders: z.array(z.object({ number: z.number().nullable(), status: z.string().max(40), at, currency: z.string().max(10), total: money, itemsTotal: money, fee: money,
    items: z.array(z.object({ name: short, quantity: z.number(), amount: money, choices: z.array(z.object({ label: z.string().max(80), value: z.string().max(500) })).max(40) })).max(20),
    customer: z.object({ name: short, phone: short }), method: short, payment: short, delivery: z.record(z.string(), z.string().max(500)), note: z.string().max(500).nullable() })).max(10),
  bookings: z.array(z.object({ service: z.string().max(200), customer: z.string().max(200), contact: short, note: z.string().max(500).nullable(), startsAt: at, endsAt: at, status: z.string().max(40) })).max(10),
  questions: z.array(z.object({ question: z.string().max(500), status: z.string().max(40), at })).max(20),
  actions: z.array(z.object({ capability: z.string().max(80), point: z.string().max(40), outcome: z.string().max(20), reason: z.string().max(80).nullable(), at })).max(120),
});
export type Created = z.infer<typeof createdContract>;

export const detailContract = z.object({
  title: z.string().max(200), transcript,
  problems: z.array(z.string().max(120)).max(20),
  criteria: z.array(z.object({ label: z.string().max(80), outcome: z.enum(["pass", "fail", "not_evaluated"]), evidence: z.string().max(2000), explanation: z.string().max(2000) })).max(12),
  expected: z.object({ orders: z.number(), bookings: z.number(), total: z.string().max(40).nullable(), staff: z.boolean().optional() }),
  stored: z.object({ orders: z.number(), bookings: z.number(), total: z.string().max(200).nullable() }),
  reason: z.string().max(120).optional(),
  /** Customer messages without an answer: the place in the transcript, the cause and the question left to the owner. */
  unanswered: z.array(z.object({ at: z.number().int().nonnegative(), cause: z.string().max(40), question: z.string().max(500).optional() })).max(40).optional(),
  /** Absent in tests run before it was kept. Unreadable records never cost the result of the conversation. */
  created: createdContract.optional().catch(undefined),
});
export type TestDetail = z.infer<typeof detailContract>;
export type TestResult = { scenarioId: string; action: "passed" | "failed" | "not_judged"; conversation: "passed" | "failed" | "needs_person" | "not_judged"; costUsd: number; detail: TestDetail };

/** Against the agent customers write to: its model, what the test does without, and a version of the code that is not this one. */
export type Sameness = { model: string | null; differences: Difference[]; otherCode: boolean };
export const sameness = (content: Snapshot, runnerCommit: string | null = null): Sameness => {
  const published = process.env.SOURCE_COMMIT?.slice(0, 8);
  return { model: content.models?.customer ?? null, differences: differences(content), otherCode: Boolean(published && runnerCommit && [published, runnerCommit].every(commit => /^[0-9a-f]{8}$/.test(commit)) && runnerCommit !== published) };
};

export async function loadTest(id: string): Promise<{ run: TestRun; snapshot: SnapshotHead; titles: Record<string, string>; groups: Record<string, Group>; results: TestResult[]; live: LiveConversation[]; same: Sameness } | null> {
  const db = createServiceSupabase();
  const found = await db.from("agent_test_runs").select(`${RUN},live,agent_test_snapshots(id,content_hash,created_at,approved_at,content)`).eq("id", id).maybeSingle();
  if (found.error) fail(found.error);
  if (!found.data) return null;
  const { data, error } = await db.from("agent_test_results").select("scenario_id,action_outcome,conversation_outcome,cost_usd,detail").eq("run_id", id).order("position");
  if (error) fail(error);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const copy = found.data.agent_test_snapshots as any;
  const live = found.data.status === "running" ? liveContract.safeParse(found.data.live) : null;
  const scenarios = buildScenarios(copy.content as Snapshot);
  return { run: run(found.data), same: sameness(copy.content as Snapshot, found.data.runner_commit), live: live?.success ? live.data : [], snapshot: head(copy), titles: Object.fromEntries(scenarios.map(s => [s.id, s.title])), groups: Object.fromEntries(scenarios.map(s => [s.id, s.group])),
    results: (data ?? []).map(r => ({ scenarioId: r.scenario_id, action: r.action_outcome, conversation: r.conversation_outcome, costUsd: Number(r.cost_usd), detail: r.detail as TestDetail })) };
}

/** Starts at once within the admin's own limit; above it, waits for another admin. The database decides which. */
export async function requestTest(input: { snapshotId: string; scenarioIds: string[]; maxCostUsd: number }, userId: string): Promise<{ ok: true; id: string } | { ok: false; code: string }> {
  const { data, error } = await createServiceSupabase().rpc("request_agent_test", { p_user: userId, p_snapshot: input.snapshotId, p_scenarios: input.scenarioIds, p_max_cost: input.maxCostUsd });
  if (error?.code === "P0001") return { ok: false, code: error.message };
  if (error) fail(error);
  return { ok: true, id: (data as { id: string }).id };
}
export async function approveTest(id: string, userId: string) {
  const { data, error } = await createServiceSupabase().rpc("approve_agent_test", { p_user: userId, p_run: id });
  if (error) fail(error);
  return Boolean(data);
}
export async function cancelTest(id: string) {
  const { error } = await createServiceSupabase().rpc("cancel_agent_test", { p_run: id });
  if (error) fail(error);
}
export async function runnerSeenAt(): Promise<string | null> {
  const { data, error } = await createServiceSupabase().from("agent_test_runner").select("seen_at").maybeSingle();
  if (error) fail(error);
  return data?.seen_at ?? null;
}

// The runner's side.
export async function claimTest(commit: string) {
  const { data, error } = await createServiceSupabase().rpc("claim_agent_test", { p_commit: commit });
  if (error) fail(error);
  const claimed = data as { lost: { id: string; business_id: string }[]; run: { id: string; token: string; scenarioIds: string[]; maxCostUsd: number; snapshot: Snapshot } | null };
  for (const lost of claimed.lost) await recordStepFailed(CAPABILITY, lost.business_id, "runner", new Error("runner_lost"), lost.id);
  return claimed.run;
}
export async function reportTest(id: string, token: string, result?: TestResult) {
  const { data, error } = await createServiceSupabase().rpc("report_agent_test", { p_run: id, p_token: token, p_result: result ?? null });
  if (error) fail(error);
  return data as { held: boolean; cancel: boolean };
}
/** What is said right now. A lost one is replaced by the next, so a failure is the runner's to ignore. */
export async function reportLive(id: string, token: string, live: LiveConversation[]) {
  const { data, error } = await createServiceSupabase().rpc("report_agent_test_live", { p_run: id, p_token: token, p_live: live });
  if (error) fail(error);
  return Boolean(data);
}
export async function finishTest(id: string, token: string, costUsd: number, errorCode?: string) {
  const { data, error } = await createServiceSupabase().rpc("finish_agent_test", { p_run: id, p_token: token, p_cost: costUsd, p_error: errorCode ?? null });
  if (error) fail(error);
  const closed = data as { businessId: string; status: TestStatus } | null;
  if (!closed) return false;
  if (closed.status === "failed") await recordSystem(CAPABILITY, "step_failed", { businessId: closed.businessId, reason: `run:${errorCode}`.slice(0, 80), ref: id });
  else await recordCompleted(CAPABILITY, closed.businessId, id);
  return true;
}
