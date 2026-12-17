import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withModelBudget } from "@/lib/ai/budget";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { consolidate, type Consolidation } from "@/lib/knowledge/consolidation";
import { readBusinessSources } from "@/lib/orchestration/business-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { BriefingError } from "./briefing";
import { EXPERIENCE_DAYS, summarizeExperience, type Experience, type ExperienceInput } from "./experience";
import { proactiveOperations } from "./proactive-actions";
import { ActionError, actionsEnabled, recordsOf, storeProposal, type Access, type OwnerAction } from "./proactive-actions-service";
import { itemRefsOf, NOTE_KINDS, reflect, reflectionPromptHash, type NoteKind, type ReflectionInput } from "./reflection";

/**
 * Phase 6 learning (docs/audits/proactive-6-learning.md): the deterministic experience summary and memory consolidation,
 * the weekly reflection over them, and the owner's decisions on its notes. Off unless the business's learning_reflection
 * switch is on (platform admin). The reflection runs in the budget scope "learning.reflection" and is skipped without a
 * model call when there is nothing to review or nothing changed since the last run. Codes only in tracking.
 */
export const REFLECTION_BUDGET_SCOPE = "learning.reflection";
export const REFLECTION_DEFAULT_DAILY_MICRO_USD = 30_000;
const DAY = 86_400_000;
const missing = (code?: string) => code === "42P01" || code === "42703" || code === "PGRST205" || code === "PGRST202";

/** The switch; false when off or not migrated. */
export async function learningEnabled(db: SupabaseClient, businessId: string) {
  const read = await db.from("businesses").select("learning_reflection").eq("id", businessId).maybeSingle();
  if (missing(read.error?.code)) return false;
  if (read.error) throw new BriefingError(503);
  return read.data?.learning_reflection === true;
}

/** The business's own history for the experience summary, last EXPERIENCE_DAYS days, this business only. */
export async function readExperienceInput(db: SupabaseClient, businessId: string, now: number): Promise<ExperienceInput> {
  const since = new Date(now - EXPERIENCE_DAYS * DAY).toISOString();
  const [actions, readings, notices, findings, continuations] = await Promise.all([
    db.from("business_proposed_actions").select("id,operation,source_kind,state,continuation_id,learning_note_id").eq("business_id", businessId).gte("created_at", since).limit(500),
    db.from("business_attention_reading_feedback").select("reading_id,choice").eq("business_id", businessId).gte("created_at", since).limit(500),
    db.from("latest_attention_feedback").select("kind,state").eq("business_id", businessId).gte("created_at", since).limit(500),
    db.from("business_attention_findings").select("id,level,times_observed,customers").eq("business_id", businessId).gte("updated_at", since).limit(200),
    db.from("knowledge_request_continuations").select("id,state,result_code").eq("business_id", businessId).gte("updated_at", since).limit(200),
  ]);
  for (const read of [actions, readings, notices, findings, continuations]) if (read.error) throw new Error("experience_unavailable");
  const actionRows = (actions.data ?? []) as { id: string; operation: string; source_kind: string; state: string; continuation_id: string | null; learning_note_id: string | null }[];
  const outcomes = actionRows.length ? await db.from("business_action_outcomes").select("action_id,verdict,sufficient,execution,evaluated_at,id")
    .eq("business_id", businessId).in("action_id", actionRows.map(a => a.id)).order("evaluated_at", { ascending: false }).order("id", { ascending: false }) : { data: [], error: null };
  if (outcomes.error) throw new Error("experience_unavailable");
  const latest = new Map<string, { actionId: string; verdict: string; sufficient: boolean; execution: string }>();
  for (const o of (outcomes.data ?? []) as { action_id: string; verdict: string; sufficient: boolean; execution: string }[])
    if (!latest.has(o.action_id)) latest.set(o.action_id, { actionId: o.action_id, verdict: o.verdict, sufficient: o.sufficient, execution: o.execution });
  return {
    actions: actionRows.map(a => ({ id: a.id, operation: a.operation, sourceKind: a.source_kind, state: a.state, continuationId: a.continuation_id, learningNoteId: a.learning_note_id })),
    outcomes: [...latest.values()],
    readingFeedback: ((readings.data ?? []) as { reading_id: string; choice: string }[]).map(r => ({ readingId: r.reading_id, choice: r.choice })),
    noticeFeedback: (notices.data ?? []) as { kind: string; state: string }[],
    findings: ((findings.data ?? []) as { id: string; level: string; times_observed: number; customers: (string | null)[] | null }[])
      .map(f => ({ id: f.id, level: f.level, timesObserved: f.times_observed, customers: f.customers ?? [] })),
    continuations: ((continuations.data ?? []) as { id: string; state: string; result_code: string | null }[]).map(c => ({ id: c.id, state: c.state, resultCode: c.result_code })),
  };
}

/** What the business's memory stored, for the deterministic consolidation check. */
export async function readConsolidation(db: SupabaseClient, businessId: string): Promise<Consolidation> {
  const [entries, lessons, requests, review] = await Promise.all([
    db.from("knowledge_entries").select("id,title,body,is_active,source,owner_edited_at,updated_at").eq("business_id", businessId).eq("is_active", true).limit(500),
    db.from("agent_training_memories").select("id,kind,instruction,is_active,updated_at").eq("business_id", businessId).eq("is_active", true).limit(300),
    db.from("knowledge_requests").select("id,question,created_at").eq("business_id", businessId).eq("status", "open").limit(100),
    db.from("knowledge_review_checks").select("status,findings,checked_at").eq("business_id", businessId).maybeSingle(),
  ]);
  if (entries.error || lessons.error || requests.error || review.error) throw new Error("consolidation_unavailable");
  return consolidate({
    entries: ((entries.data ?? []) as { id: string; title: string; body: string | null; is_active: boolean; source: unknown; owner_edited_at: string | null; updated_at: string }[])
      .map(e => ({ id: e.id, title: e.title ?? "", body: e.body ?? "", isActive: e.is_active, source: e.source, ownerEditedAt: e.owner_edited_at, updatedAt: e.updated_at })),
    lessons: ((lessons.data ?? []) as { id: string; kind: string; instruction: string | null; is_active: boolean; updated_at: string }[])
      .map(l => ({ id: l.id, kind: l.kind, instruction: l.instruction, isActive: l.is_active, updatedAt: l.updated_at })),
    requests: ((requests.data ?? []) as { id: string; question: string; created_at: string }[]).map(r => ({ id: r.id, question: r.question, createdAt: r.created_at })),
    review: review.data ? { status: String(review.data.status), findings: review.data.findings as Record<string, number> | null, checkedAt: String(review.data.checked_at) } : null,
  });
}

const trackRun = (businessId: string, point: string, reason?: string) =>
  recordCapabilityEvents([{ businessId, capability: "system.learning_reflection", point, mode: "live", ref: "weekly", ...(reason ? { reason } : {}) }]);

/** Monday of the week, as the run's key. */
export const weekOf = (now: number) => {
  const day = new Date(now); const shift = (day.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - shift)).toISOString().slice(0, 10);
};

type ClaimedRun = { id: string; business_id: string; attempts: number };
/** One claimed run: compute, skip without a model call when there is nothing new, otherwise reflect once and store. */
export async function reflectOne(db: SupabaseClient, run: ClaimedRun, now: number): Promise<{ status: "done" | "skipped" | "failed"; code?: string; notes?: unknown[]; factsHash?: string }> {
  const businessId = run.business_id;
  if (!await learningEnabled(db, businessId)) return { status: "skipped", code: "disabled" };
  const experience = summarizeExperience(await readExperienceInput(db, businessId, now));
  const consolidation = await readConsolidation(db, businessId);
  if (!experience.facts.length && !consolidation.items.length) return { status: "skipped", code: "nothing_to_review" };
  const factsHash = factsHashOf(experience, consolidation);
  const previous = await db.from("business_learning_runs").select("facts_hash").eq("business_id", businessId).eq("status", "done").neq("id", run.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (previous.error) throw new Error("runs_unavailable");
  if (previous.data?.facts_hash === factsHash) return { status: "skipped", code: "unchanged" };

  const modules = await runtimeModules(businessId);
  const sources = await readBusinessSources(db, businessId, { modules });
  const cited = consolidation.items.flatMap(itemRefsOf).filter(ref => ref.startsWith("knowledge:"));
  const business = await db.from("businesses").select("name,proactive_actions").eq("id", businessId).maybeSingle();
  if (business.error) throw new Error("business_unavailable");
  const input: ReflectionInput = { business: { name: String(business.data?.name ?? "") }, experience, consolidation,
    records: recordsOf(sources, cited).filter(r => r.kind === "knowledge" && cited.includes(`knowledge:${r.id}`)).slice(0, 24),
    // A proposed change becomes a Phase 4 proposal, so it is offered only where proposals are on.
    offered: business.data?.proactive_actions ? proactiveOperations().filter(o => !o.module || !modules || modules.includes(o.module)) : [] };
  const answer = await withModelBudget({ businessId, scope: REFLECTION_BUDGET_SCOPE, defaultDailyMicroUsd: REFLECTION_DEFAULT_DAILY_MICRO_USD, ttlSeconds: 180 },
    () => reflect(input));
  if (!answer.ok) return { status: "failed", code: String(answer.reason).slice(0, 40) };
  const { notes, dropped } = answer.reflection;
  if (dropped.length) await trackRun(businessId, "notes_dropped", dropped.map(d => d.code).slice(0, 3).join(","));
  return { status: "done", factsHash, notes };
}

export const factsHashOf = (experience: Experience, consolidation: Consolidation) =>
  // Same computed input, same reflection: the week is skipped. The consolidation items are compared by their refs.
  createHash("sha256").update(JSON.stringify([experience.hash, consolidation.items])).digest("hex");

/** The weekly job: claims this week's runs of businesses with reflection on and finishes each. */
export async function runLearningReflections(now = Date.now()) {
  const db = createServiceSupabase();
  const claimed = await db.rpc("claim_learning_runs", { p_week: weekOf(now), p_limit: 10, p_lease_seconds: 600 });
  if (missing(claimed.error?.code)) return { claimed: 0, done: 0, skipped: 0, failed: 0 };
  if (claimed.error) throw new Error("claim_failed");
  const summary = { claimed: 0, done: 0, skipped: 0, failed: 0 };
  for (const run of (claimed.data ?? []) as ClaimedRun[]) {
    summary.claimed++;
    const result = await reflectOne(db, run, now).catch(() => ({ status: "failed" as const, code: "run_error" }));
    const finished = await db.rpc("finish_learning_run", { p_business: run.business_id, p_run: run.id, p_attempt: run.attempts,
      p_result: result.status === "done" ? { status: "done", factsHash: result.factsHash, promptHash: reflectionPromptHash(), notes: result.notes } : { status: result.status, code: result.code } });
    if (finished.error) { summary.failed++; await trackRun(run.business_id, "failed", "finish_failed"); continue; }
    const state = String(finished.data) as "done" | "skipped" | "failed" | "stale";
    if (state === "done" || state === "skipped" || state === "failed") summary[state]++;
    await trackRun(run.business_id, state, result.status === "done" ? undefined : result.code);
  }
  return summary;
}

export type LearningNote = { id: string; kind: NoteKind; statement: string; evidence: string[]; uncertainty: string | null;
  change: { operation: string; input: Record<string, unknown> } | null; state: "open" | "accepted" | "dismissed" | "superseded"; actionId: string | null; createdAt: string };
export type LearningView = { enabled: false } | { enabled: true; experience: Experience; consolidation: Consolidation; notes: LearningNote[];
  lastRun: { week: string; status: string; failure: string | null; notes: number; finishedAt: string | null } | null; proposals: boolean;
  /** Registry titles of the operations the facts and notes name. */
  operations: Record<string, string> };

/** What the owner sees (access from ownerAccess, in the route): the computed experience and memory check (always current), and the reflection's notes. */
export async function loadLearning(access: Access, now = Date.now()): Promise<LearningView> {
  const db = createServiceSupabase();
  if (!await learningEnabled(db, access.businessId)) return { enabled: false };
  const [input, consolidation, notes, run, proposals] = await Promise.all([
    readExperienceInput(db, access.businessId, now), readConsolidation(db, access.businessId),
    db.from("business_learning_notes").select("id,kind,statement,evidence,uncertainty,change,state,action_id,created_at").eq("business_id", access.businessId)
      .in("state", ["open", "accepted", "dismissed"]).gte("created_at", new Date(now - 60 * DAY).toISOString()).order("created_at", { ascending: false }).limit(40),
    db.from("business_learning_runs").select("week,status,failure,notes,finished_at").eq("business_id", access.businessId).order("week", { ascending: false }).limit(1).maybeSingle(),
    actionsEnabled(db, access.businessId),
  ]).catch(() => { throw new BriefingError(503); });
  if (notes.error || run.error) throw new BriefingError(503);
  return { enabled: true, experience: summarizeExperience(input), consolidation, proposals,
    operations: Object.fromEntries(proactiveOperations().map(o => [o.key, o.title])),
    notes: ((notes.data ?? []) as { id: string; kind: NoteKind; statement: string; evidence: string[]; uncertainty: string | null; change: LearningNote["change"];
      state: LearningNote["state"]; action_id: string | null; created_at: string }[]).filter(n => NOTE_KINDS.includes(n.kind))
      .map(n => ({ id: n.id, kind: n.kind, statement: n.statement, evidence: n.evidence, uncertainty: n.uncertainty, change: n.change, state: n.state, actionId: n.action_id, createdAt: n.created_at })),
    lastRun: run.data ? { week: String(run.data.week), status: String(run.data.status), failure: run.data.failure as string | null, notes: Number(run.data.notes), finishedAt: run.data.finished_at as string | null } : null };
}

export type NoteDecision = { status: "dismissed" | "accepted"; action?: OwnerAction } | { status: "unchanged" | "failed"; code: string };
const trackNote = (businessId: string, point: string, ref: string, reason?: string) =>
  recordCapabilityEvents([{ businessId, capability: "assistant.learning_notes", point, mode: "live", ref, ...(reason ? { reason } : {}) }]);

/**
 * The owner's decision on one note. Dismiss: closed, nothing changes. Accept (proposed changes only): the change is
 * prepared by the existing coordinator with the owner's access and stored as a Phase 4 proposal (source "learning");
 * it runs only when the owner approves that proposal, with its preview, receipt and outcome measurement.
 */
export async function decideLearningNote(access: Access, noteId: string, decision: "accept" | "dismiss", now = Date.now()): Promise<NoteDecision> {
  const db = createServiceSupabase();
  if (!await learningEnabled(db, access.businessId)) throw new ActionError(409, "disabled");
  const read = await db.from("business_learning_notes").select("id,kind,state,statement,change,evidence,run_id,business_learning_runs!inner(prompt_hash)")
    .eq("business_id", access.businessId).eq("id", noteId).maybeSingle();
  if (read.error) throw new BriefingError(503);
  if (!read.data) throw new ActionError(404, "note_not_found");
  const note = read.data as unknown as { id: string; kind: NoteKind; state: string; statement: string; change: { operation: string; input: Record<string, unknown> } | null; evidence: string[];
    business_learning_runs: { prompt_hash: string | null } };
  if (note.state !== "open") throw new ActionError(409, "not_open");
  if (decision === "dismiss") {
    const done = await db.rpc("decide_learning_note", { p_business: access.businessId, p_note: noteId, p_user: access.userId, p_decision: "dismiss", p_action: null });
    if (done.error) throw new BriefingError(503);
    await trackNote(access.businessId, "dismissed", note.kind);
    return { status: "dismissed" };
  }
  if (note.kind !== "proposed_change" || !note.change) throw new ActionError(409, "not_a_change");
  if (!await actionsEnabled(db, access.businessId)) throw new ActionError(409, "proposals_disabled");
  // The operation must still be one this business may prepare now (modules can change after the note was written).
  const modules = await runtimeModules(access.businessId);
  const offered = proactiveOperations().find(o => o.key === note.change!.operation && (!o.module || !modules || modules.includes(o.module)));
  if (!offered || Object.keys(note.change.input).some(field => !offered.fields.includes(field))) return { status: "failed", code: "operation_not_offered" };
  const stored = await storeProposal(db, access, { kind: "learning", id: note.id },
    { status: "proposed", operation: offered.key, input: note.change.input, rationale: note.statement.slice(0, 600), basis: note.evidence.slice(0, 10) }, null,
    { promptHash: note.business_learning_runs.prompt_hash ?? "0".repeat(64), now, learningNoteId: note.id });
  let actionId: string | null = null;
  let action: OwnerAction | undefined;
  if (stored.status === "stored") { actionId = stored.id; action = stored.result.action; }
  else if (stored.status === "already_open") {
    const open = await db.from("business_proposed_actions").select("id").eq("business_id", access.businessId).eq("source_kind", "learning").eq("source_id", note.id)
      .in("state", ["proposed", "executing"]).maybeSingle();
    actionId = (open.data as { id: string } | null)?.id ?? null;
  } else {
    await trackNote(access.businessId, stored.status, note.kind);
    return stored.status === "unchanged" ? { status: "unchanged", code: "unchanged" } : { status: "failed", code: "not_preparable" };
  }
  if (!actionId) throw new BriefingError(503);
  const done = await db.rpc("decide_learning_note", { p_business: access.businessId, p_note: noteId, p_user: access.userId, p_decision: "accept", p_action: actionId });
  if (done.error) throw new BriefingError(503);
  await trackNote(access.businessId, "accepted", note.kind);
  return { status: "accepted", ...(action ? { action } : {}) };
}
