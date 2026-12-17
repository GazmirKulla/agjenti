import { semanticConversationTitle } from "@/lib/conversations/semantic-title";
import { outcomeOf } from "@/lib/actions/operations/outcome";
import { recordSystem } from "@/lib/tracking/system-events";
import { logUnexpected } from "@/lib/tracking/failure";
import { turnFailureEvent } from "./failure-kind";
import { storableBlocks } from "./blocks";
import { trackBlockStorage } from "@/lib/tracking/assistant-events";
import { readConfigurationProgress } from "@/lib/actions/operations/plans";
import { withAssistantRequest } from "@/lib/tracking/assistant-request";
import { bearerClient } from "@/lib/auth/request";
import { createHash } from "node:crypto";
import { createServerSupabase } from "@/lib/supabase/server";
import { createServiceSupabase } from "@/lib/supabase/service";
import { assessBusinessCapabilities } from "@/lib/capabilities/assessment";
import { refreshPlanCapability } from "./action-plan";
import { loadSelectedContext, openTicket, type Access, type PlanResult } from "./service";
import { parseUIContext, type AssistantUIContext } from "./context";
import { PersistenceError } from "./persistence-error";
import { timed } from "./turn-timing";
import { after } from "next/server";
import { OperationError } from "@/lib/actions/operations/error";
import { AssistantError } from "./model";

/** The server's own reason for a refusal (written by our code, never the model's or the owner's text). */
function refusal(error: unknown) {
  return error instanceof OperationError || error instanceof AssistantError ? ` ${error.message.slice(0, 300)}` : "";
}
import { nextPlanSnapshot, safePlanSnapshot, modelHistory, retainedPlanForReply, type PlanningPreferences, type RecoverablePlan, type ConversationView, type StoredConversation, type StoredMessage, type StoredPlan } from "./persistence-model";
import { raisedCode, type DatabaseError } from "@/lib/supabase/errors";

export { PersistenceError };
export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function storageError(error: DatabaseError): never {
  // Codes write_assistant_conversation raises (named before the Assistant was renamed).
  const code = raisedCode(error);
  if (code === "migo_revision_conflict" || code === "migo_request_conflict" || code === "migo_busy") throw new PersistenceError("Biseda ndryshoi ose po përpunohet në një dritare tjetër. Rifresko dhe rishqyrto.", 409);
  if (code === "migo_not_found") throw new PersistenceError("Biseda nuk është më e disponueshme.", 404);
  if (code === "migo_forbidden") throw new PersistenceError("Nuk ke më qasje në këtë biznes.", 403);
  throw new PersistenceError("Historiku nuk u ruajt. Provo përsëri; mos e trajto kërkesën si të përfunduar.");
}
export async function writeConversation(access: Access, id: string, operation: string, revision: number | null = null, request: string | null = null, payload: unknown = {}) {
  const { data, error } = await createServiceSupabase().rpc("write_assistant_conversation", {
    p_business: access.businessId, p_user: access.userId, p_id: id, p_operation: operation,
    p_revision: revision, p_request: request, p_payload: payload,
  });
  if (error) storageError(error);
  return data as StoredConversation & { duplicate?: boolean; conversation?: StoredConversation };
}
export async function readConversation(access: Access, id: string, before?: number, attempt = 0): Promise<ConversationView> {
  if (!isUuid(id)) throw new PersistenceError("Bisedë e pavlefshme.", 400);
  // User JWT + real RLS, including membership revocation and private ownership.
  const db = (access.accessToken ? bearerClient(access.accessToken) : await createServerSupabase());
  const owner = await db.from("assistant_conversations").select("*").eq("id", id).eq("business_id", access.businessId).eq("owner_user_id", access.userId).maybeSingle();
  if (owner.error) storageError(owner.error);
  if (!owner.data) throw new PersistenceError("Biseda nuk është më e disponueshme.", 404);
  let query = db.from("assistant_messages").select("*").eq("conversation_id", id).order("seq", { ascending: false }).limit(51);
  if (before) query = query.lt("seq", before);
  const [messages, plan] = await Promise.all([query, db.from("assistant_plan_snapshots").select("revision,snapshot,preferences")
    .eq("conversation_id", id).eq("revision", owner.data.plan_revision).maybeSingle()]);
  if (messages.error || plan.error) storageError(messages.error ?? plan.error);
  const fence = await db.from("assistant_conversations").select("revision").eq("id", id).maybeSingle();
  if (fence.error) storageError(fence.error);
  if (!fence.data) throw new PersistenceError("Biseda nuk është më e disponueshme.", 404);
  if (fence.data.revision !== owner.data.revision) {
    if (attempt >= 1) throw new PersistenceError("Biseda po ndryshon. Rifresko përsëri.", 409);
    return readConversation(access, id, before, attempt + 1);
  }
  const rows = (messages.data ?? []).slice(0, 50) as StoredMessage[];
  return { conversation: owner.data as StoredConversation, messages: rows.reverse(),
    before: (messages.data?.length ?? 0) > 50 ? rows[0].seq : null, plan: plan.data as StoredPlan | null };
}
export async function listConversations(access: Access, cursor?: string) {
  const db = (access.accessToken ? bearerClient(access.accessToken) : await createServerSupabase());
  let query = db.from("assistant_conversations").select("id,title,revision,plan_revision,updated_at,pending_request,pending_since")
    .eq("business_id", access.businessId).eq("owner_user_id", access.userId).order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(21);
  if (cursor) {
    let parts: string[];
    try { parts = JSON.parse(Buffer.from(cursor, "base64url").toString()); } catch { throw new PersistenceError("Faqëzim i pavlefshëm.", 400); }
    if (!Array.isArray(parts) || !/^[0-9T:.+Z-]{20,40}$/.test(parts[0]) || !Number.isFinite(Date.parse(parts[0])) || !isUuid(parts[1])) throw new PersistenceError("Faqëzim i pavlefshëm.", 400);
    query = query.or(`updated_at.lt.${parts[0]},and(updated_at.eq.${parts[0]},id.lt.${parts[1]})`);
  }
  const { data, error } = await query;
  if (error) storageError(error);
  const conversations = (data ?? []).slice(0, 20) as StoredConversation[];
  const last = conversations.at(-1);
  return { conversations, next: data && data.length > 20 && last ? Buffer.from(JSON.stringify([last.updated_at, last.id])).toString("base64url") : null };
}

/** Read-only recovery. No preparation ticket, execution or publication can occur here. */
export async function reassessPlan(access: Access, plan: StoredPlan | null) {
  if (!plan) return { plan: null, recovery: { verified: true, message: "" } };
  const snapshot = safePlanSnapshot(plan.snapshot);
  try {
    if (snapshot.configuration) snapshot.configuration = await readConfigurationProgress(access.businessId,access.userId,snapshot.configuration.planId,access.accessToken);
    if (snapshot.context) await loadSelectedContext(access, parseUIContext(snapshot.context));
    for (const id of snapshot.context?.selectedEntityIds ?? []) {
      await loadSelectedContext(access, { page: "products", entryPoint: "contextual", entityType: "product", entityId: id });
    }
    if (snapshot.target) {
      const tables: Record<string, string> = { product: "products", service: "booking_services", knowledge: "knowledge_entries", agent: "ai_agents", booking: "bookings", profile: "businesses" };
      const table = tables[snapshot.target.kind];
      if (!table) throw Error("Ky propozim duhet të përgatitet përsëri.");
      let q = createServiceSupabase().from(table).select("*").eq("id", snapshot.target.id);
      if (table !== "businesses") q = q.eq("business_id", access.businessId);
      else q = q.eq("id", access.businessId);
      const row = await q.maybeSingle();
      if (row.error || !row.data || snapshot.target.updatedAt && row.data.updated_at !== snapshot.target.updatedAt ||
        snapshot.target.revision !== undefined && row.data.revision !== snapshot.target.revision) throw Error("Elementi ndryshoi ose nuk është më i disponueshëm.");
    }
    if (snapshot.visualDraft) {
      const row = await createServiceSupabase().from("visual_workflows").select("revision").eq("business_id", access.businessId).maybeSingle();
      if (!access.modules.includes("workflows") || row.error || (row.data?.revision ?? 0) !== snapshot.visualDraft.revision)
        throw Error("Drafti ndryshoi. Rishqyrto propozimin në editor.");
    }
    // Orders come only from the products now: a saved plan for an order workflow is not applied.
    if (snapshot.linearDraft || snapshot.orderDraft)
      throw Error("Ky propozim nuk vlen më: Agjenti i merr porositë nga produktet, jo nga një workflow. Ndrysho produktin te Produktet.");
    if (snapshot.actionPlan) {
      const assessments = await assessBusinessCapabilities(access.businessId, { userId: access.userId }, {
        keys: snapshot.actionPlan.steps.flatMap(step => step.requiredCapability ? [step.requiredCapability] : []),
      });
      for (const assessment of assessments) snapshot.actionPlan = refreshPlanCapability(snapshot.actionPlan, assessment);
    }
    return { plan: { ...plan, snapshot }, recovery: { verified: true, message: "Plan i rikthyer. Kontrollet u rifreskuan; çdo veprim kërkon miratim të ri." } };
  } catch (error) {
    if (snapshot.actionPlan) snapshot.actionPlan = { ...snapshot.actionPlan, steps: snapshot.actionPlan.steps.map(step =>
      step.readiness === "UNSUPPORTED" ? step : { ...step, readiness: "BLOCKED", capabilityReadiness: null, reasonCode: "recovery_requires_revalidation" }) };
    return { plan: { ...plan, snapshot }, recovery: { verified: false, message: error instanceof Error ? error.message : "Plani kërkon rivlerësim." } };
  }
}

export type DurableRequest = { conversationId?: unknown; requestId?: unknown; revision?: unknown };

/** The stored reply of a request, read as the owner (row-level security keeps it to their own conversations). */
async function storedReply(access: Access, id: string, requestId: string) {
  const db = (access.accessToken ? bearerClient(access.accessToken) : await createServerSupabase());
  const previous = await db.from("assistant_messages").select("kind").eq("conversation_id", id).eq("request_id", requestId).eq("role", "assistant").maybeSingle();
  if (previous.error) storageError(previous.error);
  return previous.data as { kind: string } | null;
}

/**
 * Whether this request already has a completed reply, so a resend can only recover it (persistedTurn never runs a
 * request twice). Used to let an owner whose plan messages ran out still get back an answer already given.
 */
export async function recoversStoredReply(access: Access, body: DurableRequest) {
  if (!isUuid(body.conversationId) || !isUuid(body.requestId)) return false;
  const reply = await storedReply(access, body.conversationId, body.requestId);
  return !!reply && reply.kind !== "interrupted";
}
export async function persistedTurn(
  access: Access, body: DurableRequest,
  /** readsUntilMarked: the turn only reads unless a step marks a possible change (markPossibleEffect). Without it,
   * every failure is treated as an uncertain outcome. */
  input: { content: string; context?: unknown; mode: string; fingerprintData?: unknown; readsUntilMarked?: boolean },
  run: (history: ReturnType<typeof modelHistory>, prior: RecoverablePlan | undefined, preferences: PlanningPreferences) => Promise<PlanResult & { saved?: boolean; outcome?: unknown; recoveryContext?: AssistantUIContext; onboarding?: { question?: unknown } }>,
) {
  if (!isUuid(body.conversationId) || !isUuid(body.requestId) || !Number.isInteger(body.revision) || Number(body.revision) < 0)
    throw new PersistenceError("Kërkesa e bisedës është e pavlefshme.", 400);
  const id = body.conversationId, requestId = body.requestId;
  const context = parseUIContext(input.context);
  const fingerprint = createHash("sha256").update(JSON.stringify([input.mode, input.content, context, input.fingerprintData])).digest("hex");
  const { started, view } = await timed(access, "begin", async () => {
    const started = await writeConversation(access, id, "begin", Number(body.revision), requestId, { content: input.content, context, fingerprint });
    return { started, view: await readConversation(access, id) };
  });
  if (started.duplicate) {
    const previous = await storedReply(access, id, requestId);
    if (!previous || previous.kind === "interrupted")
      throw new PersistenceError("Kërkesa është ruajtur, por përgjigjja ende nuk është konfirmuar. Mos e dërgo sërish si veprim të ri.", 409);
    return { message: "Kjo kërkesë është trajtuar. U rikthye historia, pa përsëritur veprimin.",
      saved: previous.kind === "backend_outcome", recovered: true, persistence: view };
  }
  // Past the request's own work, what remains is storing its reply.
  let stored = false;
  const turn = { effect: !input.readsUntilMarked };
  try {
    const history = modelHistory(view.messages.filter(m => m.request_id !== requestId));
    const data = await withAssistantRequest(requestId, () => run(history, view.plan?.snapshot, view.plan?.preferences ?? {}), turn);
    stored = true;
    const ticket = data.token ? openTicket(data.token, access) : undefined;
    const targetKind = ticket?.action.split("_")[0];
    const retained = retainedPlanForReply(view.plan?.snapshot, data);
    // Briefings, chart replies and onboarding answers are informational: no plan revision.
    const informational = Boolean(data.briefing || data.onboarding || data.reportChart);
    const target = ticket?.before && targetKind && ["product", "service", "knowledge", "agent", "booking", "profile"].includes(targetKind) ? { kind: targetKind, id: ticket.id,
      updatedAt: typeof ticket.before.updated_at === "string" ? ticket.before.updated_at : undefined,
      revision: typeof ticket.before.revision === "number" ? ticket.before.revision : undefined } : undefined;
    const snapshot = informational ? undefined : nextPlanSnapshot(retained, { message: data.message, actionPlan: data.actionPlan, preview: data.preview,
      configuration: data.configuration, visualDraft: data.workflow?.proposed ? { graph: data.workflow.proposed, revision: data.workflow.workspace.revision } : undefined },
      input.content, data.recoveryContext ?? context, target);
    const blocks = data.saved || data.onboarding?.question ? [] : storableBlocks(data.blocks, access.businessId);
    const titleMessages = [...history, { role: "user", content: input.content }, { role: "assistant", content: data.message ?? "" }];
    // Normally the title follows the reply (titleAfterReply). Where the database has no 'title' operation yet (the code
    // deployed before its migration), the title goes with 'finish' as before, so no title is paid for and then lost.
    const inFinish = view.conversation.title_generated === false && !titleOperationAvailable() && !(await titleAttemptsExhausted(access, id))
      ? await timed(access, "title", () => semanticConversationTitle(access.businessId, titleMessages, id)) : null;
    const write = writeConversation(access, id, "finish", null, requestId, {
      ...(inFinish ? { title: inFinish } : {}),
      content: (data.message || "Kontrollo propozimin.").slice(0, 12000),
      ...(blocks.length ? { blocks } : {}),
      ...(!informational ? { snapshot, preferences: retained ? view.plan?.preferences ?? {} : {} } : {}),
      ...(data.onboarding?.question ? { question: data.onboarding.question } : {}),
      ...(data.saved ? { outcome: data.outcome } : {}),
    });
    if (view.conversation.title_generated === false && !inFinish && titleOperationAvailable()) titleAfterReply(access, id, requestId, titleMessages, write);
    const { finished, persistence } = await timed(access, "persist", async () => {
      const finished = blocks.length ? await trackBlockStorage(access.businessId, requestId, write, Boolean(data.reportChart) || blocks.some(b => b.type === "chart")) : await write;
      if (inFinish) await recordSystem("assistant.conversation_title", finished.title === inFinish ? "stored" : "deferred", { businessId: access.businessId, ref: id, ...(finished.title !== inFinish ? { reason: "storage:existing_title_preserved" } : {}) });
      return { finished, persistence: await readConversation(access, id) };
    });
    if (persistence.conversation.revision !== finished.revision)
      return { message: "Biseda ndryshoi në një dritare tjetër. U rikthye gjendja më e re; rishqyrto çdo propozim.", recovered: true, persistence };
    // Never persist or return an internal outcome envelope as client-supplied input.
    const { outcome: _outcome, recoveryContext: _context, replacePlan: _replacePlan, ...result } = data;
    void _replacePlan;
    void _outcome;
    void _context;
    return { ...result, persistence };
  } catch (error) {
    // A turn that only read changed nothing and can be asked again; after a possible change the outcome is unknown.
    const readOnly = !turn.effect;
    // A confirmation the server knows changed nothing (refused before writing, or expired) says so; anything else is unknown.
    const known = outcomeOf(error);
    const failed: { content: string; outcome?: { status: string } } = readOnly
      ? { content: "Përgjigjja nuk u përfundua. Asgjë nuk u ndryshua; mund ta pyesësh përsëri.", outcome: { status: "read_failed" } }
      : known === "failed" || known === "expired"
        ? { content: known === "expired" ? "Konfirmimi skadoi: asgjë nuk ndryshoi. Përgatite ndryshimin përsëri."
          : `Ndryshimi nuk u zbatua: asgjë nuk ndryshoi.${refusal(error)}`, outcome: { status: known } }
        : { content: "Kërkesa u ndërpre ose rezultati nuk u konfirmua. Kontrollo gjendjen përpara riprovimit." };
    await timed(access, "fail", async () => {
      try { await writeConversation(access, id, "fail", null, requestId, failed); }
      catch {
        // The stored conversation may not yet take an outcome on an interrupted message: keep the turn closed with its text.
        if (failed.outcome) try { await writeConversation(access, id, "fail", null, requestId, { content: failed.content }); } catch { /* Remains visibly pending/interrupted; no success is fabricated. */ }
      }
    });
    // Why the request was interrupted, as a code from the kind of error (never its text), so Shëndeti shows it.
    logUnexpected("assistant_turn", "assistant.turn", requestId, error);
    // A failure the code did not expect also names its step (search, planner, storage…), since its cause is otherwise only in the server log.
    // A business restriction refused before anything changed is neutral ("refused"); never after a possible change whose
    // outcome is not known to be "nothing changed", and never by HTTP status (failure-kind.ts).
    const { point, reason } = turnFailureEvent(error, readOnly, stored ? "storage" : "request");
    await recordSystem("assistant.turn", point, { businessId: access.businessId, reason, ref: requestId });
    throw error;
  }
}

/** Conversations whose title is being generated in this process: one generation at a time per conversation. */
const titling = new Map<string, Promise<void>>();
/** Until when the database is known to lack the 'title' operation (migration not yet applied): titles go with finish. */
/** Paid title generations that failed for one conversation before later turns stop trying. */
export const TITLE_FAILED_ATTEMPTS = 2;

/**
 * Whether this conversation's title already failed TITLE_FAILED_ATTEMPTS times: counted from the outcome events the
 * generator records with the conversation as `ref` (no new storage). Then no paid call: the title stays the default and
 * the owner can rename it; a neutral event says why. A failed read is not a count: the turn tries as before.
 * Events recorded before `ref` was added do not count, so a conversation stuck before then gets its two attempts.
 */
export async function titleAttemptsExhausted(access: Pick<Access, "businessId">, id: string): Promise<boolean> {
  const read = await Promise.resolve().then(() => createServiceSupabase().from("capability_events").select("id")
    .eq("capability", "assistant.conversation_title").eq("point", "failed").eq("ref", id).eq("business_id", access.businessId)
    .limit(TITLE_FAILED_ATTEMPTS)).catch(() => null);
  if (!read || read.error || (read.data?.length ?? 0) < TITLE_FAILED_ATTEMPTS) return false;
  await recordSystem("assistant.conversation_title", "deferred", { businessId: access.businessId, ref: id, reason: "generation:attempts_exhausted" });
  return true;
}

let titleOperationMissingUntil = 0;
const TITLE_RECHECK_MS = 10 * 60_000;
export const titleOperationAvailable = () => Date.now() >= titleOperationMissingUntil;

/**
 * A new conversation's title, off the request's critical path. Paid generations are avoided, not only duplicate writes:
 * - it waits for the reply to be stored: no reply, no title and no model call (the next turn tries again, the existing
 *   deferred recovery: title_generated stays false);
 * - just before the model call it reads whether a title was set meanwhile (another turn, a rename): then no call;
 * - one generation per conversation at a time in this process (a quick second turn does not start another).
 * The write is the `title` operation (no revision bump, never over a rename or an earlier title; the row update reaches
 * the panel's list through the realtime invalidation). It runs whether or not the request is still connected;
 * after(promise) keeps it alive where the platform would stop work once the response is sent, and is not relied on.
 */
export function titleAfterReply(access: Access, id: string, requestId: string, messages: { role: string; content: string }[], reply: Promise<unknown>): Promise<void> | null {
  if (titling.has(id)) return null;
  const task = (async () => {
    try { await reply; } catch { return; }
    const db = createServiceSupabase();
    const current = await db.from("assistant_conversations").select("title_generated").eq("id", id).eq("business_id", access.businessId).maybeSingle();
    // Unknown (a failed read) or already titled: no paid call; a failed read leaves it to the next turn.
    if (current.error || !current.data || current.data.title_generated !== false) return;
    if (await titleAttemptsExhausted(access, id)) return;
    const title = await semanticConversationTitle(access.businessId, messages, id).catch(() => null);
    if (!title) return;
    const { data, error } = await db.rpc("write_assistant_conversation", { p_business: access.businessId, p_user: access.userId, p_id: id,
      p_operation: "title", p_revision: null, p_request: requestId, p_payload: { title } });
    if (error) {
      // The operation does not exist yet: later turns put the title in finish instead (checked again in a while).
      if (raisedCode(error) === "migo_invalid") titleOperationMissingUntil = Date.now() + TITLE_RECHECK_MS;
      await recordSystem("assistant.conversation_title", "failed", { businessId: access.businessId, reason: raisedCode(error) === "migo_invalid" ? "storage:no_title_operation" : "storage:failed", ref: id });
      return;
    }
    const stored = data as { title?: string };
    await recordSystem("assistant.conversation_title", stored.title === title ? "stored" : "deferred", { businessId: access.businessId, ref: id,
      ...(stored.title !== title ? { reason: "storage:existing_title_preserved" } : {}) });
  })().catch(() => undefined).finally(() => titling.delete(id));
  titling.set(id, task);
  try { after(task); } catch { /* Outside a request, or registered too late: the promise completes on its own. */ }
  return task;
}
