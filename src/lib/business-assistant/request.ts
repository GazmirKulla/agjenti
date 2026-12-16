import { revalidatePath } from "next/cache";
import { reportChartQuestion, orderChartReply } from "./report-chart";
import { composedAnswersOn } from "./report-surface";
import { isIndependentRequest } from "./request-relation";
import { resolveMaterials, linksInText, type AssistantMaterial } from "./materials";
import { parseUIContext, type AssistantUIContext } from "./context";
import { executeTicket, openTicket, prepareBookingSelection, planRequest, type Access } from "./service";
import { persistedTurn, PersistenceError, reassessPlan, recoversStoredReply } from "./persistence";
import { AssistantError } from "./model";
import { atStage } from "./failure-stage";
import { timed } from "./turn-timing";
import { readPersonalAssistantName } from "./identity";
import { loadBriefing } from "./briefing";
import { briefingQuestion } from "./briefing-intent";
import { briefingReply } from "./briefing-model";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";
import { hiddenModuleHint } from "@/lib/dashboard/modules/visibility";
import { simulateVisualWorkflow } from "@/lib/workflows/visual/test-actions";
import { dashboardLanguage } from "@/lib/dashboard/language/core";
import { consumeAssistantMessage, consumeAssistantReply, loadBillingUsage } from "@/lib/billing/service";
import { onboardingTurn, remindOnboarding } from "@/lib/onboarding/assistant-chat";
import { parseQuickReply } from "@/lib/onboarding/assistant-chat-model";
import { ContinuationError } from "@/lib/onboarding/continuation";

/**
 * The owner's Assistant request after the route has checked the origin, the session and the
 * business: each step below reads only the server's `access`, never a tenant from the body.
 */
export type AssistantRequest = {
  slug: string;
  /** The original HTTP request: briefing and charts read the native caller's identity from it. */
  request: Request;
  access: Access;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Untrusted JSON: each step validates the fields it reads.
type Body = any;
type History = { role: "user" | "assistant"; content: string }[];

export async function answerAssistantRequest(req: AssistantRequest, body: Body) {
  if (!body || typeof body !== "object") throw new AssistantError("Kërkesë e pavlefshme.");
  if (body.mode === "workflow_test") return simulateWorkflow(req, body);
  if (body.mode === "confirm") return confirmChange(req, body);
  return answerMessage(req, body);
}

/** Refreshes the business dashboard; false when the cache could not be refreshed. */
function refreshDashboard(slug: string) {
  try { revalidatePath(`/b/${slug}`, "layout"); return true; }
  catch { return false; }
}

async function simulateWorkflow({ slug, access }: AssistantRequest, body: Body) {
  if (!access.modules.includes("workflows")) throw new AssistantError("Workflow-t nuk janë aktivë për këtë biznes.");
  const result = await simulateVisualWorkflow(slug, body.graph, body.message, body.session);
  if (result.error || !result.turn) throw new AssistantError(result.error ?? "Prova nuk përfundoi.");
  return { reply: result.turn.reply, session: result.session, handoff: result.turn.handoff, advisoryHandoff: result.turn.advisoryHandoff };
}

const savedTables: Record<string, string> = { operation: "business_operation_receipts", product: "products", service: "booking_services", knowledge: "knowledge_entries", agent: "ai_agents", profile: "businesses", booking: "bookings", workflow: "assistant_visual_requests" };
const planActions = new Set(["operation_plan", "operation_resume", "configuration_apply"]);

/** Applies a reviewed change and says where it was saved. */
async function executeReviewed(access: Access, token: string) {
  const ticket = openTicket(token, access);
  const result = await executeTicket(access, token);
  // Saved into a section the owner hid: say so and offer to show it.
  const navigation = await loadNavigationProfile(access.businessId).catch(() => null);
  const operationKey = ticket.action === "operation" ? (ticket.values.operation as { key?: string } | undefined)?.key : undefined;
  const moduleHint = navigation ? hiddenModuleHint(ticket.action, navigation.hiddenModules ?? [], operationKey) : null;
  if (moduleHint) Object.assign(result, {
    moduleHint,
    message: `${result.message ?? "Ndryshimi u ruajt."} Seksioni “${moduleHint.label}” është i fshehur në menu.`,
  });
  const reference = {
    table: planActions.has(ticket.action) ? "business_operation_plans" : savedTables[ticket.action.split("_")[0]],
    ...(ticket.action === "booking_create" ? { request_key: `assistant:${ticket.id}` } : { id: ticket.id }),
  };
  return { ...result, saved: true, outcome: { status: "backend_acknowledged", action: ticket.action,
    ...("configurationEffect" in result && result.configurationEffect ? { configurationEffect: result.configurationEffect } : {}),
    reference } };
}

async function confirmChange({ slug, access }: AssistantRequest, body: Body) {
  if (typeof body.token !== "string" || body.token.length > 300000)
    throw new AssistantError("Konfirmim i pavlefshëm.");
  // Keep legacy callers compatible; the owner assistant UI uses durable requests.
  const result = body.conversationId
    ? await persistedTurn(access, body, { content: "Konfirmova ndryshimin e shqyrtuar.", mode: "confirm", fingerprintData: body.token }, () => executeReviewed(access, body.token))
    : await executeTicket(access, body.token);
  const warning = refreshDashboard(slug) ? undefined : "Ndryshimi u ruajt. Rifresko faqen për të përditësuar pamjen.";
  return { ...result, ...(!body.conversationId ? { saved: true } : {}), ...(warning ? { warning } : {}) };
}

function readHistory(body: Body): History {
  if (
    body.mode !== "plan" ||
    typeof body.text !== "string" ||
    (!body.text.trim() && !body.attachments?.length && !body.links?.length) ||
    body.text.length > 12000
  )
    throw new AssistantError("Shkruaj deri në 12,000 karaktere ose shto një material.");
  const history: { role?: unknown; content?: unknown }[] = Array.isArray(body.history) ? body.history.slice(-8) : [];
  if (history.some(m => !m || !["user", "assistant"].includes(String(m.role)) || typeof m.content !== "string" || m.content.length > 12000))
    throw new AssistantError("Biseda është shumë e gjatë. Fillo një kërkesë të re.");
  return history as History;
}

/**
 * Every assistant reply is one message of the payer's plan, like a reply to a customer. A resend of a request whose reply
 * is already stored only recovers it (no new work), so it is not refused when the messages have run out.
 */
async function assertAllowance(access: Access, body: Body) {
  const allowance = await loadBillingUsage(access.businessId).catch(() => null);
  if (allowance && allowance.available <= 0 && !await recoversStoredReply(access, body))
    throw new AssistantError("Mesazhet e paketës për këtë muaj mbaruan. Asistenti rifillon me rinovimin e paketës ose me një paketë më të madhe.");
}
/**
 * A reply in a conversation is counted by its request, also when a resend recovers it (only a reply never counted is
 * counted then). persistedTurn has validated both ids before the work could succeed. Outside a conversation there is
 * no stored reply to key on.
 */
async function counted<T>(access: Access, body: Body, work: Promise<T>) {
  const value = await work;
  await timed(access, "billing", () => body.conversationId
    ? consumeAssistantReply(access.businessId, String(body.conversationId), String(body.requestId))
    : consumeAssistantMessage(access.businessId));
  return value;
}

async function answerMessage(req: AssistantRequest, body: Body) {
  const history = readHistory(body);
  const parsed = parseUIContext(body.context);
  // A changed view (Phase 3) goes only to the planner, which verifies it; it is never stored with the message, given to
  // another model call or kept as a later turn's context.
  const activeView = parsed?.activeView;
  const context = parsed && withoutView(parsed);
  const answered = await answerOnboarding(req, body);
  if (answered) return answered;
  await timed(req.access, "allowance", () => assertAllowance(req.access, body));
  if (body.bookingSelection !== undefined) return counted(req.access, body, reviewBookingSelection(req, body, context));
  // With composed answers on (surfaces and analytics), number questions go to the planner and its readers: the fixed
  // shortcuts below would bypass the owner's presentation wishes, the coverage rules and the controls. Off, as before.
  const composed = await timed(req.access, "switches", () => composedAnswersOn(req.access.businessId));
  const briefingPeriod = composed ? null : await timed(req.access, "briefing_intent", () => briefingQuestion(body.text));
  if (briefingPeriod && !body.attachments?.length && !body.links?.length) return counted(req.access, body, answerBriefing(req, body, context, briefingPeriod));
  return planMessage(req, body, history, context, composed, activeView);
}

type View = AssistantUIContext["activeView"];
const withoutView = (context: AssistantUIContext): AssistantUIContext => { const { activeView: _view, ...rest } = context; void _view; return rest; };
const withView = (context: AssistantUIContext | undefined, view: View) => context && view ? { ...context, activeView: view } : context;

/**
 * A reply to an open onboarding question is stored as an answer; anything else in that
 * conversation continues to the normal assistant (null). Answers are not charged.
 */
async function answerOnboarding({ slug, access }: AssistantRequest, body: Body) {
  if (body.bookingSelection !== undefined || !body.conversationId || body.attachments?.length || body.links?.length || linksInText(body.text).length || body.pendingToken !== undefined) return null;
  let quickReply;
  try { quickReply = parseQuickReply(body.onboarding); } catch { throw new AssistantError("Përgjigje e pavlefshme."); }
  try {
    const answered = await onboardingTurn(access, { ...body, onboarding: quickReply });
    if (answered) {
      // The answer is saved; navigation refreshes later if this fails.
      if (answered.profileChanged) refreshDashboard(slug);
      return answered;
    }
  } catch (error) {
    if (error instanceof ContinuationError) throw new PersistenceError(error.message, error.status);
    throw error;
  }
  if (quickReply) throw new PersistenceError("Kjo pyetje nuk është më e hapur. Rifresko bisedën.", 409);
  return null;
}

async function reviewBookingSelection({ access }: AssistantRequest, body: Body, context: AssistantUIContext | undefined) {
  if (!body.conversationId || body.pendingToken || body.attachments?.length || body.links?.length)
    throw new AssistantError("Rishiko rezervimin në bisedën përkatëse.");
  return persistedTurn(access, body, { content: body.text.trim(), context, mode: "plan", fingerprintData: body.bookingSelection },
    async () => ({ ...await prepareBookingSelection(access, body.bookingSelection), replacePlan: true }));
}

/**
 * Explicit user questions may join the existing history. Automatic Home reads use GET and never
 * touch persistence. Read-only questions do not reassess or execute old plans.
 */
async function answerBriefing({ slug, request, access }: AssistantRequest, body: Body, context: AssistantUIContext | undefined, period: NonNullable<Awaited<ReturnType<typeof briefingQuestion>>>) {
  const answer = async () => {
    const briefing = await loadBriefing(slug, period, undefined, request);
    return { briefing, ...briefingReply(briefing, dashboardLanguage(body.language)) };
  };
  if (!body.conversationId) return answer();
  return remindOnboarding(access, body.conversationId, await persistedTurn(access, body, { content: body.text.trim(), context, mode: "plan", readsUntilMarked: true },
    async (_history, prior) => ({ ...await atStage("briefing", answer), recoveryContext: prior?.context ?? context })));
}

async function planMessage(req: AssistantRequest, body: Body, history: History, context: AssistantUIContext | undefined, composed = false, view?: View) {
  const assistantName = body.assistantName === undefined ? undefined : readPersonalAssistantName(body.assistantName);
  if (assistantName === null) throw new AssistantError("Emri i asistentit duhet të ketë 1–32 karaktere në një rresht.");
  if (body.pendingToken !== undefined && (typeof body.pendingToken !== "string" || body.pendingToken.length > 300000)) throw new AssistantError("Propozim i pavlefshëm.");
  if (body.links !== undefined && !Array.isArray(body.links)) throw new AssistantError("Linke të pavlefshme.");
  const links = [...new Set([...(body.links ?? []), ...linksInText(body.text)])];
  const materials = await timed(req.access, "materials", () => resolveMaterials(body.attachments ?? [], links, req.access.userId, req.access.businessId));
  if (body.conversationId) return counted(req.access, body, planInConversation(req, body, context, links, materials, assistantName, composed, view));
  return planWithoutConversation(req, body, history, context, materials, assistantName, composed, view);
}

type Prior = Parameters<Parameters<typeof persistedTurn>[3]>[1];
type Preferences = Parameters<Parameters<typeof persistedTurn>[3]>[2];

async function planInConversation({ slug, request, access }: AssistantRequest, body: Body, context: AssistantUIContext | undefined, links: string[], materials: AssistantMaterial[], assistantName: string | undefined, composed = false, view?: View) {
  return remindOnboarding(access, body.conversationId, await persistedTurn(access, body, {
    content: body.text.trim(), context, mode: "plan", readsUntilMarked: true,
    fingerprintData: [body.attachments ?? [], links],
  }, async (history, prior, preferences) => {
    if (!materials.length && !body.pendingToken && !composed) {
      const chart = await atStage("chart", () => timed(access, "chart_intent", () => reportChartQuestion(body.text.trim(), history)));
      if (chart) return { ...await atStage("chart", () => timed(access, "chart", () => orderChartReply(slug, chart, request))), recoveryContext: prior?.context ?? context };
    }
    // A complete current command starts its own review; an unrelated stale draft
    // must not prevent preparing it or silently substitute its old selection.
    if (prior && !materials.length && await atStage("relation", () => timed(access, "relation", () => isIndependentRequest(body.text.trim(), prior!.request, context)))) { prior = undefined; preferences = {}; }
    const continued = prior ? await atStage("prior_plan", () => timed(access, "prior_plan", () => continuePriorPlan(access, prior!, context))) : { prior, context };
    const result = await atStage("planner", () => planRequest(access, body.text.trim(), history, withView(continued.context, view), body.pendingToken, materials, assistantName, continued.prior, preferences as Preferences));
    // The acknowledged write remains successful if refresh fails.
    if (result.saved) refreshDashboard(slug);
    return { ...result, recoveryContext: continued.context };
  }));
}

const targetPages: Record<string, string> = { product: "products", service: "services", knowledge: "knowledge", booking: "bookings", agent: "agents" };
const selectedIds = (context: AssistantUIContext | undefined) =>
  context?.selectedEntityIds?.length ? context.selectedEntityIds : context?.entityId ? [context.entityId] : [];

/**
 * Re-checks the earlier plan against current data. Stored context is historical data:
 * selection or revision conflicts are never silently retargeted.
 */
async function continuePriorPlan(access: Access, stored: NonNullable<Prior>, context: AssistantUIContext | undefined) {
  const checked = await reassessPlan(access, { revision: 0, snapshot: stored, preferences: {} });
  if (!checked.recovery.verified) throw new PersistenceError(`${checked.recovery.message} Fillo një bisedë të re për një objektiv tjetër.`, 409);
  const prior = checked.plan!.snapshot;
  const targetContext = prior.target && targetPages[prior.target.kind]
    ? parseUIContext({ page: targetPages[prior.target.kind], entityType: prior.target.kind, entityId: prior.target.id, entryPoint: "contextual" }) : undefined;
  const retainedContext = targetContext ?? prior.context;
  const priorIds = selectedIds(retainedContext), nextIds = selectedIds(context);
  if (priorIds.length && nextIds.length && JSON.stringify([...priorIds].sort()) !== JSON.stringify([...nextIds].sort()))
    throw new PersistenceError("Ky plan i përket një elementi tjetër. Fillo një bisedë të re për zgjedhjen e re.", 409);
  return { prior, context: priorIds.length && !nextIds.length ? retainedContext : context };
}

async function planWithoutConversation({ slug, request, access }: AssistantRequest, body: Body, history: History, plain: AssistantUIContext | undefined, materials: AssistantMaterial[], assistantName: string | undefined, composed = false, view?: View) {
  const text = body.text.trim();
  const context = withView(plain, view);
  if (!materials.length && !body.pendingToken && !composed) {
    const chart = await timed(access, "chart_intent", () => reportChartQuestion(text, history));
    if (chart) return counted(access, body, timed(access, "chart", () => orderChartReply(slug, chart, request)));
  }
  if (assistantName !== undefined) return counted(access, body, planRequest(access, text, history, context, body.pendingToken, materials, assistantName));
  if (materials.length) return counted(access, body, planRequest(access, text, history, context, body.pendingToken, materials));
  if (body.pendingToken !== undefined) return counted(access, body, planRequest(access, text, history, context, body.pendingToken));
  return counted(access, body, context ? planRequest(access, text, history, context) : planRequest(access, text, history));
}
