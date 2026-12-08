import type { SupabaseClient } from "@supabase/supabase-js";
import { withModelBudget } from "@/lib/ai/budget";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { readBusinessSources } from "@/lib/orchestration/business-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { BriefingError } from "./briefing";
import { actionPromptHash, draftAction, proactiveOperations, type ActionInput } from "./proactive-actions";
import {
  ACTIONS_BUDGET_SCOPE, ACTIONS_DEFAULT_DAILY_MICRO_USD, actionsEnabled, ActionError, continuationsEnabled, COLUMNS, ownerAccess, readSource,
  storeProposal, type Access, type Row,
} from "./proactive-actions-service";

/**
 * Phase 6 knowledge continuation (docs/audits/proactive-6-learning.md §1). A recommendation whose action needed what
 * only the owner knows waits on a Knowledge Request (asked by proposeAction). When the owner answers it as business
 * knowledge, the database marks the continuation ready (in the answer's own transaction, whatever path answered it).
 * It resumes here, in an owner's request, because preparing a preview needs the owner's authority:
 *   - right after the answer is saved (answerKnowledgeQuestion, after the response), and
 *   - when Aktiviteti next lists the actions and sees one ready (the page asks for it).
 * Each resume is claimed with a lease and an attempt number; the finish is fenced by that number, so a second request
 * or a retried one cannot record twice. "Resumed" is recorded only by finish_action_continuation, which requires the new
 * proposal to be stored. Before drafting again it revalidates: the switches, the owner's access (ownerAccess), the
 * answer is still active knowledge, the recommendation still exists and is still a recommendation, and no proposal is
 * open for it. The new draft gets no "ask" (contract 1): a continuation never asks again, so it cannot loop.
 */
export const MAX_ATTEMPTS = 5;
const LEASE_SECONDS = 120;
const PER_REQUEST = 2;

type Claimed = { id: string; business_id: string; request_id: string; source_kind: "finding" | "reading"; source_id: string; attempts: number };
export type ResumeResult = { status: "resumed"; actionId: string } | { status: "concluded" | "retry"; code: string };

const track = (businessId: string, point: string, ref: string, reason?: string) =>
  recordCapabilityEvents([{ businessId, capability: "system.action_continuation", point, mode: "live", ref, ...(reason ? { reason } : {}) }]);

/** One claimed continuation: revalidate, draft again with the new knowledge, store the proposal. Never throws for a cause it can name. */
export async function resumeOne(db: SupabaseClient, access: Access, row: Claimed, now = Date.now()): Promise<ResumeResult> {
  if (!await actionsEnabled(db, access.businessId) || !await continuationsEnabled(db, access.businessId)) return { status: "retry", code: "disabled" };
  const request = await db.from("knowledge_requests").select("status,scope,knowledge_entry_id").eq("business_id", access.businessId).eq("id", row.request_id).maybeSingle();
  if (request.error) return { status: "retry", code: "read_failed" };
  const answer = request.data as { status: string; scope: string | null; knowledge_entry_id: string | null } | null;
  if (!answer || answer.status !== "answered" || answer.scope !== "business" || !answer.knowledge_entry_id) return { status: "concluded", code: "answer_not_knowledge" };
  const entry = await db.from("knowledge_entries").select("id,is_active").eq("business_id", access.businessId).eq("id", answer.knowledge_entry_id).maybeSingle();
  if (entry.error) return { status: "retry", code: "read_failed" };
  if (!entry.data?.is_active) return { status: "concluded", code: "knowledge_inactive" };

  // A proposal already open for this recommendation: if it is this continuation's own (stored before a lost finish), it
  // is the result; otherwise the open one stands and this continuation has nothing to add.
  const open = await db.from("business_proposed_actions").select("id,continuation_id,state,expires_at").eq("business_id", access.businessId)
    .eq("source_kind", row.source_kind).eq("source_id", row.source_id).in("state", ["proposed", "executing"]).maybeSingle();
  if (open.error) return { status: "retry", code: "read_failed" };
  if (open.data) {
    const existing = open.data as { id: string; continuation_id: string | null };
    return existing.continuation_id === row.id ? { status: "resumed", actionId: existing.id } : { status: "concluded", code: "already_open" };
  }

  const modules = await runtimeModules(access.businessId);
  const offered = proactiveOperations().filter(o => !o.module || !modules || modules.includes(o.module));
  if (!offered.length) return { status: "concluded", code: "not_supported" };
  const sources = await readBusinessSources(db, access.businessId, { modules });
  let actionSource;
  try { actionSource = await readSource(db, access.businessId, { kind: row.source_kind, id: row.source_id }, sources, [`knowledge:${answer.knowledge_entry_id}`]); }
  catch (error) {
    if (error instanceof ActionError) return { status: "concluded", code: error.code === "source_not_found" ? "source_gone" : "not_a_recommendation" };
    return { status: "retry", code: "read_failed" };
  }
  // The owner's answer must be among the records the draft sees; it is put first, and a source without it is not resumed.
  if (!actionSource.records.some(r => r.kind === "knowledge" && r.id === answer.knowledge_entry_id)) return { status: "concluded", code: "knowledge_not_readable" };
  const input: ActionInput = { business: { name: access.name, instructions: String(sources.agent?.instructions ?? "").slice(0, 2000) }, source: actionSource, offered };
  const drafted = await withModelBudget({ businessId: access.businessId, scope: ACTIONS_BUDGET_SCOPE, defaultDailyMicroUsd: ACTIONS_DEFAULT_DAILY_MICRO_USD, ttlSeconds: 120 },
    () => draftAction(input));
  // A model or budget failure is transient: the continuation waits and is tried again (backoff, then failed).
  if (!drafted.ok) return { status: "retry", code: String(drafted.reason).slice(0, 40) };
  const action = drafted.action;
  if (action.status === "invalid") return { status: "concluded", code: "invalid" };
  if (action.status !== "proposed") return { status: "concluded", code: action.status };
  const stored = await storeProposal(db, access, row.source_kind === "finding" ? { kind: "finding", id: row.source_id } : { kind: "reading", id: row.source_id },
    action, actionSource, { promptHash: actionPromptHash(false), now, continuationId: row.id, extraBasis: [`knowledge:${answer.knowledge_entry_id}`] });
  if (stored.status === "stored") return { status: "resumed", actionId: stored.id };
  if (stored.status === "already_open") {
    // Raced with the owner's own request for the same recommendation: whichever was stored stands.
    const now2 = await db.from("business_proposed_actions").select(COLUMNS + ",continuation_id").eq("business_id", access.businessId)
      .eq("source_kind", row.source_kind).eq("source_id", row.source_id).in("state", ["proposed", "executing"]).maybeSingle();
    const mine = now2.data as (Row & { continuation_id: string | null }) | null;
    return mine?.continuation_id === row.id ? { status: "resumed", actionId: mine.id } : { status: "concluded", code: "already_open" };
  }
  return { status: "concluded", code: stored.status };
}

export type ResumeSummary = { claimed: number; resumed: number; concluded: number; retrying: number; failed: number };
/**
 * Resumes the business's due continuations in the owner's request (at most PER_REQUEST). Off unless both switches are on.
 * A failure inside one continuation becomes a retry with backoff; the claim keeps it durable across requests.
 */
export async function resumeContinuations(slug: string, request?: Request, now = Date.now()): Promise<ResumeSummary> {
  const access = await ownerAccess(slug, request);
  const db = createServiceSupabase();
  const summary: ResumeSummary = { claimed: 0, resumed: 0, concluded: 0, retrying: 0, failed: 0 };
  if (!await actionsEnabled(db, access.businessId) || !await continuationsEnabled(db, access.businessId)) return summary;
  const claimed = await db.rpc("claim_action_continuations", { p_business: access.businessId, p_limit: PER_REQUEST, p_lease_seconds: LEASE_SECONDS, p_max: MAX_ATTEMPTS });
  if (claimed.error) throw new BriefingError(503);
  for (const row of (claimed.data ?? []) as Claimed[]) {
    summary.claimed++;
    const result = await resumeOne(db, access, row, now).catch((): ResumeResult => ({ status: "retry", code: "resume_error" }));
    const finished = await db.rpc("finish_action_continuation", { p_business: access.businessId, p_id: row.id, p_attempt: row.attempts,
      p_result: result.status === "resumed" ? { status: "resumed", actionId: result.actionId } : { status: result.status, code: result.code }, p_max: MAX_ATTEMPTS });
    // Not recorded (the lease ran out and another request took it, or the database refused): the claim stays the truth.
    if (finished.error) { await track(access.businessId, "finish_failed", row.source_kind); continue; }
    const state = String(finished.data);
    if (state === "resumed") summary.resumed++;
    else if (state === "concluded") summary.concluded++;
    else if (state === "ready") summary.retrying++;
    else if (state === "failed") summary.failed++;
    // The state the database recorded; a finish for an attempt that is no longer current changes nothing ("stale").
    const point = state === "resumed" ? "resumed" : state === "concluded" ? "concluded" : state === "ready" ? "retrying" : state === "failed" ? "failed" : "stale";
    await track(access.businessId, point, row.source_kind, result.status === "resumed" ? undefined : result.code);
  }
  return summary;
}
