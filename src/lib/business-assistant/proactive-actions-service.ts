import type { SupabaseClient } from "@supabase/supabase-js";
import { withModelBudget } from "@/lib/ai/budget";
import { executeOperation, prepareOperation, type PreparedOperation } from "@/lib/actions/operations/service";
import { authenticatedReadClient } from "@/lib/auth/read-client";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { readBusinessSources, type BusinessSources } from "@/lib/orchestration/business-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { BriefingError } from "./briefing";
import { evaluateActions, type ActionOutcome, type OutcomeEntry } from "./action-outcomes-service";
import type { Verdict } from "./action-outcomes";
import {
  actionPromptHash, draftAction, previewHash, proactiveOperations, PROPOSAL_DAYS, stageOf,
  type ActionInput, type ActionSource, type ActionStage, type ActionState, type CheckedAction, type OfferedRequest,
} from "./proactive-actions";

/**
 * Phase 4 service (docs/audits/proactive-4-actions.md): the owner asks for an action from a finding or a reading;
 * the model drafts it within the budget scope "attention.actions"; the existing coordinator prepares it; the proposal
 * is stored; the owner approves (re-prepared, claimed once, executed with its receipt) or rejects it. Off unless the
 * business's proactive_actions switch is on. Codes only in tracking, never message text.
 */
export const ACTIONS_BUDGET_SCOPE = "attention.actions";
export const ACTIONS_DEFAULT_DAILY_MICRO_USD = 50_000;
const DAY = 86_400_000;
const MAX_RECORDS = 24;

export class ActionError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

export type Access = { userId: string; businessId: string; name: string; token?: string };
export async function ownerAccess(slug: string, request?: Request): Promise<Access> {
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const access = await requireBusinessAccess(identity.user.id, slug);
  if (!access) throw new BriefingError(403);
  // The evidence quotes customers: the same module the findings and readings need.
  const allowed = await identity.db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: "inbox" });
  if (allowed.error) throw new BriefingError(503);
  if (allowed.data !== true) throw new BriefingError(403);
  // A bearer (mobile) request carries its token to the operation coordinator, which reads the actor from it again.
  const bearer = request?.headers.get("authorization");
  const token = bearer?.toLowerCase().startsWith("bearer ") ? bearer.slice(7).trim() : undefined;
  return { userId: identity.user.id, businessId: access.business.id as string, name: String(access.business.name ?? ""), ...(token ? { token } : {}) };
}

/** The switch; false when off or when the column does not exist yet (not migrated). */
export async function actionsEnabled(db: SupabaseClient, businessId: string) {
  const read = await db.from("businesses").select("proactive_actions").eq("id", businessId).maybeSingle();
  if (read.error?.code === "42703") return false;
  if (read.error) throw new BriefingError(503);
  return read.data?.proactive_actions === true;
}

export const track = (businessId: string, point: string, ref: string, reason?: string) =>
  recordCapabilityEvents([{ businessId, capability: "assistant.proactive_actions", point, mode: "live", ref, ...(reason ? { reason } : {}) }]);

/** The business's records as the action gets them, each with a short ref and its own id; cited ones first. */
export function recordsOf(sources: BusinessSources, cited: readonly string[]): ActionSource["records"] {
  const all = [
    ...sources.grounding.knowledge.records.map(k => ({ stored: `knowledge:${k.id}`, id: String(k.id), kind: "knowledge", title: k.title, text: k.body ?? "" })),
    ...sources.grounding.products.records.map(p => ({ stored: `product:${p.id}`, id: String(p.id), kind: "product", title: String(p.name ?? ""),
      text: String((p as { description?: unknown }).description ?? "") })),
    ...sources.grounding.services.records.map(s => ({ stored: `service:${s.id}`, id: String(s.id), kind: "service", title: String(s.name ?? ""), text: String(s.description ?? "") })),
  ];
  const ordered = [...all.filter(r => cited.includes(r.stored)), ...all.filter(r => !cited.includes(r.stored))].slice(0, MAX_RECORDS);
  return ordered.map((r, i) => ({ ref: `r${i + 1}`, id: r.id, kind: r.kind, title: r.title, text: r.text }));
}

export type SourceKey = { kind: "finding" | "reading"; id: string };
/** The recommendation and its grounds, read from the phase that stored them, for this business only. `alsoCited` puts
 * records first (the knowledge the owner just gave, when a continuation resumes). */
export async function readSource(db: SupabaseClient, businessId: string, source: SourceKey, sources: BusinessSources, alsoCited: readonly string[] = []): Promise<ActionSource> {
  if (source.kind === "finding") {
    const read = await db.from("business_attention_findings").select("statement,recommendation,evidence,knowledge_refs")
      .eq("business_id", businessId).eq("id", source.id).maybeSingle();
    if (read.error) throw new BriefingError(503);
    if (!read.data) throw new ActionError(404, "source_not_found");
    const row = read.data as { statement: string; recommendation: string | null; evidence: { conversation_id: string; quote: string }[]; knowledge_refs: string[] };
    return { kind: "finding", statement: row.statement, recommendation: row.recommendation,
      evidence: row.evidence.slice(0, 12).map((e, i) => ({ ref: `e${i + 1}`, quote: e.quote, conversationId: e.conversation_id })),
      records: recordsOf(sources, [...alsoCited, ...row.knowledge_refs]) };
  }
  const read = await db.from("business_attention_understandings").select("outcome,action_label,reason,evidence,need,conversation_id,basis")
    .eq("business_id", businessId).eq("id", source.id).maybeSingle();
  if (read.error) throw new BriefingError(503);
  if (!read.data) throw new ActionError(404, "source_not_found");
  const row = read.data as { outcome: string; action_label: string | null; reason: string | null; evidence: string | null; need: string | null;
    conversation_id: string | null; basis: { ref?: string }[] };
  // Only a reading that recommends something is a recommendation; the others say nothing should be done, or cannot be.
  if (row.outcome !== "action_recommended" || !row.reason) throw new ActionError(409, "not_a_recommendation");
  return { kind: "reading", statement: row.reason, recommendation: [row.action_label, row.need].filter(Boolean).join(" — ") || null,
    evidence: row.evidence ? [{ ref: "e1", quote: row.evidence, conversationId: row.conversation_id }] : [],
    records: recordsOf(sources, [...alsoCited, ...(row.basis ?? []).flatMap(b => b.ref ? [b.ref] : [])]) };
}

export type ProposeResult =
  | { status: "proposed" | "existing"; action: OwnerAction }
  | { status: "no_action" | "not_supported" | "insufficient_evidence" | "unchanged"; rationale: string; missing: string | null }
  /** Phase 6: what is missing was asked of the owner; the recommendation is prepared again once they answer it as knowledge. */
  | { status: "asked"; rationale: string; missing: string | null; requestId: string; question: string }
  | { status: "failed"; code: string };

/** The owner asks for an action from one recommendation. One open proposal per source: asking again returns it. */
export async function proposeAction(slug: string, source: SourceKey, request?: Request, now = Date.now()): Promise<ProposeResult> {
  const access = await ownerAccess(slug, request);
  const db = createServiceSupabase();
  if (!await actionsEnabled(db, access.businessId)) throw new ActionError(409, "disabled");
  const open = await db.from("business_proposed_actions").select(COLUMNS).eq("business_id", access.businessId)
    .eq("source_kind", source.kind).eq("source_id", source.id).in("state", ["proposed", "executing"]).maybeSingle();
  if (open.error) throw new BriefingError(503);
  if (open.data && Date.parse((open.data as Row).expires_at) > now) return { status: "existing", action: ownerAction(open.data as Row) };
  // A waiting proposal past its time is closed first, or the open index would refuse the new one.
  if (open.data && (open.data as Row).state === "proposed") {
    const closed = await db.from("business_proposed_actions").update({ state: "expired", updated_at: new Date(now).toISOString() })
      .eq("business_id", access.businessId).eq("id", (open.data as Row).id).eq("state", "proposed");
    if (closed.error) throw new BriefingError(503);
  }

  // A recommendation that already waits on the owner's answer is not drafted again (no model call): the question stands.
  const continuations = await continuationsEnabled(db, access.businessId);
  if (continuations) {
    const waiting = await db.from("knowledge_request_continuations").select("request_id,knowledge_requests!inner(question)").eq("business_id", access.businessId)
      .eq("source_kind", source.kind).eq("source_id", source.id).in("state", ["waiting", "ready", "resuming"]).maybeSingle();
    if (waiting.error) throw new BriefingError(503);
    if (waiting.data) return { status: "asked", rationale: "", missing: null, requestId: String(waiting.data.request_id),
      question: String((waiting.data.knowledge_requests as unknown as { question: string }).question) };
  }
  const modules = await runtimeModules(access.businessId);
  const offered = proactiveOperations().filter(o => !o.module || !modules || modules.includes(o.module));
  if (!offered.length) return { status: "not_supported", rationale: "", missing: null };
  const sources = await readBusinessSources(db, access.businessId, { modules });
  const actionSource = await readSource(db, access.businessId, source, sources);
  // Phase 6: where continuations are on, the open questions are offered so the owner can be asked (contract 2).
  const requests = continuations ? await openRequests(db, access.businessId) : undefined;
  const input: ActionInput = { business: { name: access.name, instructions: String(sources.agent?.instructions ?? "").slice(0, 2000) }, source: actionSource, offered,
    ...(requests ? { requests } : {}) };

  const drafted = await withModelBudget({ businessId: access.businessId, scope: ACTIONS_BUDGET_SCOPE, defaultDailyMicroUsd: ACTIONS_DEFAULT_DAILY_MICRO_USD, ttlSeconds: 120 },
    () => draftAction(input));
  if (!drafted.ok) {
    const code = String(drafted.reason);
    await track(access.businessId, "failed", source.kind, code);
    return { status: "failed", code };
  }
  const action: CheckedAction = drafted.action;
  if (action.status === "invalid") { await track(access.businessId, "invalid", source.kind, action.code); return { status: "failed", code: action.code }; }
  if (action.status === "insufficient_evidence" && action.ask) return askOwner(db, access, source, action, requests ?? []);
  if (action.status !== "proposed") { await track(access.businessId, action.status, source.kind); return action; }

  const stored = await storeProposal(db, access, { kind: source.kind, id: source.id }, action, actionSource, { promptHash: actionPromptHash(Boolean(requests)), now });
  if (stored.status === "already_open") throw new ActionError(409, "already_open");
  return stored.result;
}

/** The switch for continuations (Phase 6); false when off or not migrated. */
export async function continuationsEnabled(db: SupabaseClient, businessId: string) {
  const read = await db.from("businesses").select("action_continuations").eq("id", businessId).maybeSingle();
  if (read.error?.code === "42703") return false;
  if (read.error) throw new BriefingError(503);
  return read.data?.action_continuations === true;
}

/** The owner's open questions, newest first, each with a short ref; the model names one by ref, never by id. */
async function openRequests(db: SupabaseClient, businessId: string): Promise<OfferedRequest[]> {
  const read = await db.from("knowledge_requests").select("id,question").eq("business_id", businessId).eq("status", "open")
    .order("created_at", { ascending: false }).limit(15);
  if (read.error) throw new BriefingError(503);
  return ((read.data ?? []) as { id: string; question: string }[]).map((r, i) => ({ ref: `q${i + 1}`, id: r.id, question: r.question }));
}

/** Asks the owner through Knowledge Requests and remembers which recommendation waits on the answer (one per source). */
async function askOwner(db: SupabaseClient, access: Access, source: SourceKey, action: Exclude<CheckedAction, { status: "proposed" } | { status: "invalid" }>,
  requests: OfferedRequest[]): Promise<ProposeResult> {
  const asked = await db.rpc("ask_owner_for_action", { p_business: access.businessId, p_user: access.userId, p_source_kind: source.kind, p_source_id: source.id,
    p_question: action.ask!.question, p_request: action.ask!.requestId });
  if (asked.error) {
    await track(access.businessId, "failed", source.kind, "ask_failed");
    return { status: "failed", code: "ask_failed" };
  }
  const { requestId } = asked.data as { requestId: string };
  const question = action.ask!.question ?? requests.find(r => r.id === requestId)?.question
    ?? String((await db.from("knowledge_requests").select("question").eq("business_id", access.businessId).eq("id", requestId).maybeSingle()).data?.question ?? "");
  await track(access.businessId, "asked_owner", source.kind);
  return { status: "asked", rationale: action.rationale, missing: action.missing, requestId, question };
}

export type StoreResult = { status: "stored"; result: ProposeResult & { status: "proposed" }; id: string }
  | { status: "unchanged" | "not_preparable"; result: ProposeResult } | { status: "already_open"; result: null };
/**
 * Prepares a checked action with the existing coordinator, with the owner's own access (the same preview, snapshot and
 * checks as anywhere else), and stores it as a proposal. Shared by the owner's request, a resumed continuation and an
 * accepted learning note; `origin` says which one it came from.
 */
export async function storeProposal(db: SupabaseClient, access: Access, source: { kind: "finding" | "reading" | "learning"; id: string },
  action: Extract<CheckedAction, { status: "proposed" }>, actionSource: ActionSource | null,
  options: { promptHash: string; now: number; continuationId?: string; learningNoteId?: string; extraBasis?: string[] }): Promise<StoreResult> {
  let prepared: PreparedOperation;
  try { prepared = await prepareOperation(access.businessId, access.userId, action.operation, action.input, access.token); }
  catch { await track(access.businessId, "not_preparable", action.operation); return { status: "not_preparable", result: { status: "failed", code: "not_preparable" } }; }
  // A proposal whose every shown field keeps its stored value would change nothing: compared as values, not read.
  if (unchanged(prepared.preview)) {
    await track(access.businessId, "unchanged", prepared.key);
    return { status: "unchanged", result: { status: "unchanged", rationale: action.rationale, missing: null } };
  }
  const basis = [...new Set([...action.basis.map(ref => actionSource ? refOf(actionSource, ref) : ref), ...(options.extraBasis ?? [])])].slice(0, 10);
  const inserted = await db.from("business_proposed_actions").insert({ business_id: access.businessId, source_kind: source.kind, source_id: source.id,
    requested_by: access.userId, operation: prepared.key, input: prepared.input, preview: prepared.preview, preview_hash: previewHash(prepared.key, prepared.input, prepared.preview),
    rationale: action.rationale, basis, prompt_hash: options.promptHash, expires_at: new Date(options.now + PROPOSAL_DAYS * DAY).toISOString(),
    ...(options.continuationId ? { continuation_id: options.continuationId } : {}), ...(options.learningNoteId ? { learning_note_id: options.learningNoteId } : {}) })
    .select(COLUMNS).single();
  if (inserted.error) {
    // Another request proposed for this source at the same moment: the open one stands.
    if (inserted.error.code === "23505") return { status: "already_open", result: null };
    throw new BriefingError(503);
  }
  await track(access.businessId, "proposed", prepared.key);
  return { status: "stored", id: (inserted.data as Row).id, result: { status: "proposed", action: ownerAction(inserted.data as Row) } };
}

/** True when the coordinator's preview lists fields and none of them would change. An operation with no listed fields
 * (pausing a conversation) is not "unchanged": its effect is not a field. */
export function unchanged(preview: unknown) {
  const fields = (preview as { fields?: { before?: unknown; after?: unknown }[] } | null)?.fields;
  return Array.isArray(fields) && fields.length > 0 && fields.every(f => JSON.stringify(f.before ?? null) === JSON.stringify(f.after ?? null));
}

/** A basis ref as stored: the record's own ref, or the evidence's conversation. */
function refOf(source: ActionSource, ref: string) {
  const record = source.records.find(r => r.ref === ref);
  if (record) return `${record.kind}:${record.id}`;
  const evidence = source.evidence.find(e => e.ref === ref);
  return evidence?.conversationId ? `conversation:${evidence.conversationId}` : `evidence:${ref}`;
}

export type DecideResult = { status: "executed"; message: string; action: OwnerAction } | { status: "changed"; action: OwnerAction }
  | { status: "rejected"; action: OwnerAction } | { status: "failed" | "uncertain"; code: string };

/**
 * The owner's decision on one proposal. Approve: claimed once (proposed -> executing), prepared again now; if what
 * would happen changed since the owner saw it, it goes back to "proposed" with the new preview for a new look;
 * otherwise executeOperation runs it with its receipt. Reject: closed with no effect.
 */
export async function decideAction(slug: string, id: string, decision: "approve" | "reject", previewSeen: string, request?: Request, now = Date.now()): Promise<DecideResult> {
  const access = await ownerAccess(slug, request);
  const db = createServiceSupabase();
  if (!await actionsEnabled(db, access.businessId)) throw new ActionError(409, "disabled");
  const stamp = new Date(now).toISOString();
  const claimed = await db.from("business_proposed_actions").update({ state: decision === "approve" ? "executing" : "rejected", decided_by: access.userId,
    decided_at: stamp, updated_at: stamp }).eq("business_id", access.businessId).eq("id", id).eq("state", "proposed").eq("preview_hash", previewSeen)
    .gt("expires_at", stamp).select(COLUMNS).maybeSingle();
  if (claimed.error) throw new BriefingError(503);
  if (!claimed.data) throw new ActionError(409, "not_open");
  const row = claimed.data as Row;
  if (decision === "reject") { await track(access.businessId, "rejected", row.operation); return { status: "rejected", action: ownerAction(row) }; }

  let prepared: PreparedOperation;
  try { prepared = await prepareOperation(access.businessId, access.userId, row.operation, row.input, access.token); }
  catch { return fail(db, access.businessId, row, "not_preparable", stamp); }
  const hash = previewHash(prepared.key, prepared.input, prepared.preview);
  if (hash !== row.preview_hash) {
    const back = await db.from("business_proposed_actions").update({ state: "proposed", decided_by: null, decided_at: null, preview: prepared.preview,
      preview_hash: hash, updated_at: stamp }).eq("business_id", access.businessId).eq("id", id).eq("state", "executing").select(COLUMNS).single();
    if (back.error) throw new BriefingError(503);
    await track(access.businessId, "changed", row.operation);
    return { status: "changed", action: ownerAction(back.data as Row) };
  }
  try {
    const result = await executeOperation(access.businessId, access.userId, prepared, access.token);
    const done = await db.from("business_proposed_actions").update({ state: "executed", receipt_id: prepared.requestId, executed_at: new Date().toISOString(),
      updated_at: new Date().toISOString() }).eq("business_id", access.businessId).eq("id", id).eq("state", "executing").select(COLUMNS).single();
    if (done.error) throw new BriefingError(503);
    await track(access.businessId, "executed", row.operation);
    // The first outcome entry: the receipt confirmed, the situation not yet observed. Never fails the approval.
    const outcome = await evaluateActions(access.businessId, [done.data as Row], Date.now(), db).then(m => m.get(id), () => undefined);
    return { status: "executed", message: result.message, action: ownerAction(done.data as Row, outcome) };
  } catch (error) {
    if (error instanceof BriefingError) throw error;
    // The coordinator's receipt says what happened: none means it refused before claiming (no effect); otherwise the
    // handler threw after the claim and the coordinator marked it uncertain, so the effect is not known.
    const receipt = await db.from("business_operation_receipts").select("state").eq("id", prepared.requestId).eq("business_id", access.businessId).maybeSingle();
    if (!receipt.error && !receipt.data) return fail(db, access.businessId, row, "not_executed", stamp);
    await db.from("business_proposed_actions").update({ state: "uncertain", updated_at: new Date().toISOString() })
      .eq("business_id", access.businessId).eq("id", id).eq("state", "executing");
    await track(access.businessId, "uncertain", row.operation);
    return { status: "uncertain", code: "execution_uncertain" };
  }
}

async function fail(db: SupabaseClient, businessId: string, row: Row, code: string, stamp: string): Promise<DecideResult> {
  await db.from("business_proposed_actions").update({ state: "failed", failure: code, updated_at: stamp }).eq("business_id", businessId).eq("id", row.id).eq("state", "executing");
  await track(businessId, "failed", row.operation, code);
  return { status: "failed", code };
}

export const COLUMNS = "id,source_kind,source_id,operation,input,preview,preview_hash,rationale,basis,state,failure,receipt_id,decided_at,executed_at,expires_at,created_at";
export type Row = { id: string; source_kind: "finding" | "reading" | "learning"; source_id: string; operation: string; input: Record<string, unknown>; preview: unknown;
  preview_hash: string; rationale: string; basis: string[]; state: ActionState; failure: string | null; receipt_id: string | null;
  decided_at: string | null; executed_at: string | null; expires_at: string; created_at: string };
export type Outcome = Verdict | "not_measured";
export type OwnerAction = {
  id: string; source: { kind: "finding" | "reading" | "learning"; id: string }; operation: string; title: string; preview: unknown; previewHash: string;
  rationale: string; basis: string[]; state: ActionState; stage: ActionStage; outcome: Outcome; evaluation: OutcomeEntry | null; history: OutcomeEntry[];
  failure: string | null; decidedAt: string | null; executedAt: string | null; expiresAt: string; createdAt: string;
};
export function ownerAction(row: Row, measured?: ActionOutcome): OwnerAction {
  const title = proactiveOperations().find(o => o.key === row.operation)?.title ?? row.operation;
  const outcome: Outcome = measured?.latest.verdict ?? "not_measured";
  return { id: row.id, source: { kind: row.source_kind, id: row.source_id }, operation: row.operation, title, preview: row.preview, previewHash: row.preview_hash,
    rationale: row.rationale, basis: row.basis, state: row.state, stage: stageOf(row.state, outcome), outcome, evaluation: measured?.latest ?? null,
    history: measured?.history ?? [], failure: row.failure, decidedAt: row.decided_at, executedAt: row.executed_at, expiresAt: row.expires_at, createdAt: row.created_at };
}

/** A recommendation that waits on (or waited on) the owner's answer: Phase 6 continuations, last 30 days. */
export type OwnerContinuation = { id: string; source: { kind: "finding" | "reading"; id: string }; requestId: string; question: string;
  state: "waiting" | "ready" | "resuming" | "resumed" | "concluded" | "superseded" | "cancelled" | "failed"; resultCode: string | null;
  resultActionId: string | null; attempts: number; updatedAt: string };
export type ActionsView = { enabled: false } | { enabled: true; actions: OwnerAction[]; continuations: OwnerContinuation[] };
/** The business's proposed actions of the last 30 days, newest first; expired ones are closed as they are read. */
export async function loadActions(slug: string, request?: Request, now = Date.now()): Promise<ActionsView> {
  const access = await ownerAccess(slug, request);
  const db = createServiceSupabase();
  if (!await actionsEnabled(db, access.businessId)) return { enabled: false };
  const stamp = new Date(now).toISOString();
  await db.from("business_proposed_actions").update({ state: "expired", updated_at: stamp }).eq("business_id", access.businessId)
    .eq("state", "proposed").lte("expires_at", stamp);
  const rows = await db.from("business_proposed_actions").select(COLUMNS).eq("business_id", access.businessId)
    .gte("created_at", new Date(now - 30 * DAY).toISOString()).order("created_at", { ascending: false }).limit(50);
  if (rows.error) throw new BriefingError(503);
  const list = (rows.data ?? []) as Row[];
  // The outcome is measured as the list is read; a failed measurement leaves the actions readable, unmeasured.
  const outcomes = await evaluateActions(access.businessId, list, now, db).catch(() => new Map<string, ActionOutcome>());
  const continuations = await continuationsEnabled(db, access.businessId) ? await readContinuations(db, access.businessId, now) : [];
  return { enabled: true, actions: list.map(row => ownerAction(row, outcomes.get(row.id))), continuations };
}

async function readContinuations(db: SupabaseClient, businessId: string, now: number): Promise<OwnerContinuation[]> {
  const read = await db.from("knowledge_request_continuations")
    .select("id,source_kind,source_id,request_id,state,result_code,result_action_id,attempts,updated_at,knowledge_requests!inner(question)")
    .eq("business_id", businessId).gte("updated_at", new Date(now - 30 * DAY).toISOString()).order("updated_at", { ascending: false }).limit(50);
  if (read.error) throw new BriefingError(503);
  return ((read.data ?? []) as unknown as { id: string; source_kind: "finding" | "reading"; source_id: string; request_id: string; state: OwnerContinuation["state"];
    result_code: string | null; result_action_id: string | null; attempts: number; updated_at: string; knowledge_requests: { question: string } }[])
    .map(r => ({ id: r.id, source: { kind: r.source_kind, id: r.source_id }, requestId: r.request_id, question: r.knowledge_requests.question, state: r.state,
      resultCode: r.result_code, resultActionId: r.result_action_id, attempts: r.attempts, updatedAt: r.updated_at }));
}
