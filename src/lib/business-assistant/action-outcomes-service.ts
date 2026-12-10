import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { evaluateOutcome, OUTCOME_EVALUATOR, stillObserved, type Evaluation, type OutcomeFacts } from "./action-outcomes";

/**
 * Phase 5 storage around the outcome evaluator (action-outcomes.ts): reads the facts of a business's executed actions
 * in a few batched queries, evaluates them, and records each change in business_action_outcomes. Runs when the owner
 * reads the actions, right after an approval, and from the daily job. Before the migration it still evaluates, and
 * keeps nothing. Codes only in tracking.
 */
export type OutcomeAction = { id: string; state: string; operation: string; input: Record<string, unknown>; source_kind: "finding" | "reading" | "learning";
  source_id: string; receipt_id: string | null; executed_at: string | null; decided_at: string | null };
export type OutcomeEntry = Omit<Evaluation, "signature"> & { evaluatedAt: string };
export type ActionOutcome = { latest: OutcomeEntry; history: OutcomeEntry[]; stored: boolean };

/** The record each proactive operation writes, and how to read its state. Identity, not meaning. */
const TARGETS: Record<string, { table: string; columns: string }> = {
  "knowledge.save": { table: "knowledge_entries", columns: "id,updated_at" },
  "product.edit": { table: "products", columns: "id,updated_at,archived_at" },
  "service.save": { table: "booking_services", columns: "id,updated_at" },
  "conversation.pause": { table: "conversations", columns: "id,updated_at,status" },
};
const HISTORY = 10;
const missingRelation = (code?: string) => code === "42P01" || code === "42883" || code === "PGRST202" || code === "PGRST205";

/** The record id an action wrote: the one it named, or the one the receipt says it created. */
const targetId = (action: OutcomeAction, receipt: { result: unknown } | undefined) => {
  if (typeof action.input.id === "string") return action.input.id;
  const created = (receipt?.result as { id?: unknown } | null)?.id;
  return typeof created === "string" ? created : null;
};

async function readFacts(db: SupabaseClient, businessId: string, actions: OutcomeAction[]) {
  const receiptIds = actions.flatMap(a => a.receipt_id ? [a.receipt_id] : []);
  const findingIds = actions.filter(a => a.source_kind === "finding").map(a => a.source_id);
  const readingIds = actions.filter(a => a.source_kind === "reading").map(a => a.source_id);
  const [receipts, findings, runs, readings] = await Promise.all([
    receiptIds.length ? db.from("business_operation_receipts").select("id,state,operation,result").eq("business_id", businessId).in("id", receiptIds) : { data: [], error: null },
    findingIds.length ? db.from("business_attention_findings").select("id,last_run_id").eq("business_id", businessId).in("id", findingIds) : { data: [], error: null },
    findingIds.length ? db.from("business_attention_finding_runs").select("id,status,finished_at").eq("business_id", businessId).neq("status", "running")
      .order("created_at", { ascending: false }).limit(20) : { data: [], error: null },
    readingIds.length ? db.from("business_attention_understandings").select("id,source_id").eq("business_id", businessId).in("id", readingIds) : { data: [], error: null },
  ]);
  if (receipts.error || findings.error || runs.error || readings.error) throw new Error("outcome_facts_unavailable");
  const receiptOf = new Map(((receipts.data ?? []) as { id: string; state: string; operation: string; result: unknown }[]).map(r => [r.id, r]));
  const situationOf = new Map(((readings.data ?? []) as { id: string; source_id: string }[]).map(r => [r.id, r.source_id]));
  const sources = [...new Set(situationOf.values())];
  const episodes = sources.length ? await db.from("business_attention_episodes").select("source_id,observed_at,resolved_at,stopped_at")
    .eq("business_id", businessId).in("source_id", sources) : { data: [], error: null };
  if (episodes.error) throw new Error("outcome_facts_unavailable");

  // One read per target table, only for the ids these actions wrote.
  const wanted = new Map<string, Set<string>>();
  for (const action of actions) {
    const id = targetId(action, action.receipt_id ? receiptOf.get(action.receipt_id) : undefined);
    if (id && TARGETS[action.operation]) (wanted.get(action.operation) ?? wanted.set(action.operation, new Set()).get(action.operation)!).add(id);
  }
  const targets = new Map<string, Record<string, unknown>>();
  await Promise.all([...wanted].map(async ([operation, ids]) => {
    const { table, columns } = TARGETS[operation];
    const read = await db.from(table).select(columns).eq("business_id", businessId).in("id", [...ids]);
    if (read.error) throw new Error("outcome_facts_unavailable");
    for (const row of (read.data ?? []) as unknown as Record<string, unknown>[]) targets.set(`${operation}:${row.id}`, row);
  }));

  const findingOf = new Map(((findings.data ?? []) as { id: string; last_run_id: string }[]).map(f => [f.id, f.last_run_id]));
  const finishedRuns = ((runs.data ?? []) as { id: string; status: string; finished_at: string | null }[]).map(r => ({ id: r.id, status: r.status, finishedAt: r.finished_at }));
  const episodeRows = (episodes.data ?? []) as { source_id: string; observed_at: string; resolved_at: string | null; stopped_at: string | null }[];

  return (action: OutcomeAction): OutcomeFacts => {
    const receipt = action.receipt_id ? receiptOf.get(action.receipt_id) : undefined;
    const id = targetId(action, receipt);
    const row = id && TARGETS[action.operation] ? targets.get(`${action.operation}:${id}`) : undefined;
    const situation = action.source_kind === "reading" ? situationOf.get(action.source_id) : undefined;
    return {
      action: { state: action.state, operation: action.operation, sourceKind: action.source_kind, executedAt: action.executed_at, decidedAt: action.decided_at },
      receipt: receipt ? { state: receipt.state, operation: receipt.operation } : null,
      target: !id || !TARGETS[action.operation] ? null
        : row && !row.archived_at ? { exists: true, updatedAt: (row.updated_at as string | null) ?? null, status: (row.status as string | null) ?? null }
        : { exists: false, updatedAt: null, status: null },
      finding: action.source_kind === "finding" && findingOf.has(action.source_id) ? { lastRunId: findingOf.get(action.source_id)! } : null,
      runs: action.source_kind === "finding" ? finishedRuns : [],
      episodes: situation ? episodeRows.filter(e => e.source_id === situation).map(e => ({ observedAt: e.observed_at, resolvedAt: e.resolved_at, stoppedAt: e.stopped_at })) : [],
    };
  };
}

const entryOf = (row: Record<string, unknown>): OutcomeEntry => ({ execution: row.execution, effect: row.effect, situation: row.situation, verdict: row.verdict,
  sufficient: row.sufficient, coverage: row.coverage, reasons: row.reasons, evaluatedAt: row.evaluated_at } as OutcomeEntry);

/**
 * Evaluates the given actions of one business now and records what changed. Actions past the observation window are
 * not evaluated again: their stored history stands. Returns, per action, the latest outcome and its history.
 */
export async function evaluateActions(businessId: string, actions: OutcomeAction[], now = Date.now(), db = createServiceSupabase()): Promise<Map<string, ActionOutcome>> {
  const result = new Map<string, ActionOutcome>();
  const measured = actions.filter(a => (a.state === "executed" || a.state === "uncertain") && (a.executed_at ?? a.decided_at));
  if (!measured.length) return result;

  const stored = await db.from("business_action_outcomes").select("action_id,execution,effect,situation,verdict,sufficient,coverage,reasons,evaluated_at")
    .eq("business_id", businessId).in("action_id", measured.map(a => a.id)).order("evaluated_at", { ascending: false }).limit(measured.length * HISTORY);
  const installed = !missingRelation(stored.error?.code);
  if (stored.error && installed) throw new Error("outcome_history_unavailable");
  const history = new Map<string, OutcomeEntry[]>();
  for (const row of (stored.data ?? []) as Record<string, unknown>[]) (history.get(String(row.action_id)) ?? history.set(String(row.action_id), []).get(String(row.action_id))!).push(entryOf(row));

  const live = measured.filter(a => stillObserved(a.executed_at ?? a.decided_at, now));
  const factsOf = live.length ? await readFacts(db, businessId, live) : null;
  const stamp = new Date(now).toISOString();
  const changed: { verdict: string; id: string }[] = [];
  for (const action of measured) {
    const past = history.get(action.id) ?? [];
    if (!factsOf || !live.includes(action)) {
      if (past.length) result.set(action.id, { latest: past[0], history: past, stored: true });
      continue;
    }
    const evaluation = evaluateOutcome(factsOf(action), now);
    const { signature, ...entry } = evaluation;
    const current: OutcomeEntry = { ...entry, evaluatedAt: stamp };
    let recorded = false;
    if (installed) {
      const write = await db.rpc("record_action_outcome", { p_business: businessId, p_action: action.id,
        p_outcome: { evaluator: OUTCOME_EVALUATOR, ...entry, signature } });
      if (write.error && !missingRelation(write.error.code)) throw new Error("outcome_not_recorded");
      recorded = write.data === true;
    }
    if (recorded) changed.push({ verdict: evaluation.verdict, id: action.operation });
    // The latest stored entry keeps its own time when nothing changed; the days observed are today's.
    const latest = recorded || !past.length ? current : { ...past[0], coverage: evaluation.coverage };
    result.set(action.id, { latest, history: recorded ? [current, ...past].slice(0, HISTORY) : past, stored: installed });
  }
  if (changed.length) await recordCapabilityEvents(changed.map(c => ({ businessId, capability: "system.action_outcome", point: c.verdict, mode: "live" as const, ref: c.id })));
  return result;
}

/**
 * The latest stored outcome of each of these actions, as the daily job and the owner's reads recorded it; nothing is
 * evaluated or written here, so a reader can show what was measured without changing it. Missing table: none stored.
 */
export async function readStoredOutcomes(businessId: string, actionIds: string[], db: SupabaseClient = createServiceSupabase()): Promise<Map<string, OutcomeEntry>> {
  const latest = new Map<string, OutcomeEntry>();
  if (!actionIds.length) return latest;
  const stored = await db.from("business_action_outcomes").select("action_id,execution,effect,situation,verdict,sufficient,coverage,reasons,evaluated_at")
    .eq("business_id", businessId).in("action_id", actionIds).order("evaluated_at", { ascending: false }).limit(actionIds.length * HISTORY);
  if (stored.error && missingRelation(stored.error.code)) return latest;
  if (stored.error) throw new Error("outcome_history_unavailable");
  for (const row of (stored.data ?? []) as Record<string, unknown>[]) if (!latest.has(String(row.action_id))) latest.set(String(row.action_id), entryOf(row));
  return latest;
}

const ACTION_COLUMNS = "id,state,operation,input,source_kind,source_id,receipt_id,executed_at,decided_at";

/** The daily job: every business with proactive actions on, its actions still observed. */
export async function runActionOutcomes(now = Date.now()) {
  const db = createServiceSupabase();
  const businesses = await db.from("businesses").select("id").eq("proactive_actions", true);
  if (businesses.error) {
    if (businesses.error.code === "42703") return { installed: false, businesses: 0, evaluated: 0, failed: 0 };
    throw new Error("businesses_unavailable");
  }
  const since = new Date(now - 30 * 86_400_000).toISOString();
  let evaluated = 0, failed = 0;
  for (const { id } of (businesses.data ?? []) as { id: string }[]) {
    const rows = await db.from("business_proposed_actions").select(ACTION_COLUMNS).eq("business_id", id).in("state", ["executed", "uncertain"]).gte("updated_at", since);
    if (rows.error) { failed++; continue; }
    try { evaluated += (await evaluateActions(id, (rows.data ?? []) as OutcomeAction[], now, db)).size; }
    catch { failed++; }
  }
  return { installed: true, businesses: (businesses.data ?? []).length, evaluated, failed };
}
