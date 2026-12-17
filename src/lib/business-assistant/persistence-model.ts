import type { ActionPlan } from "./action-plan";
import type { AssistantUIContext } from "./context";
import type { Preview } from "./model";
import type { VisualGraph } from "@/lib/workflows/visual/types";

export type PlanningPreferences = Record<string, "included" | "deferred">;
export type RecoverablePlan = {
  version: 1;
  request: string;
  context?: AssistantUIContext;
  message?: string;
  configuration?: {planId:string; state:"blocked"|"completed"; completed:string[]; total:number};
  actionPlan?: ActionPlan;
  preview?: Preview;
  target?: { kind: string; id: string; updatedAt?: string; revision?: number };
  visualDraft?: { graph: VisualGraph; revision: number };
  /** Plans saved before orders stopped coming from workflows: read only to refuse them. */
  linearDraft?: unknown;
  orderDraft?: unknown;
};
export type StoredConversation = {
  id: string; title: string; title_generated?: boolean; revision: number; plan_revision: number; updated_at: string;
  pending_request: string | null; pending_since: string | null;
};
export type StoredMessage = {
  seq: number; request_id: string; role: "user" | "assistant";
  kind: "user" | "assistant" | "backend_outcome" | "interrupted" | "onboarding" | "notice";
  blocks?: import("./blocks").MessageBlock[];
  content: string; context: AssistantUIContext; created_at: string;
  /** Structured choices of an onboarding question (kind "onboarding" only). */
  meta?: import("@/lib/onboarding/assistant-chat-model").OnboardingQuestionMeta | null;
  outcome?: { action: string; reference: { table: string; id?: string; request_key?: string }; status: string;
    configurationEffect?: import("@/lib/agents/configuration-contract").AgentConfigurationEffect }
    /** An interrupted turn that only read: nothing changed, so asking again is safe. */
    | { status: "read_failed" } | null;
};
export type StoredPlan = { revision: number; snapshot: RecoverablePlan; preferences: PlanningPreferences };
export type ConversationView = {
  conversation: StoredConversation; messages: StoredMessage[]; before: number | null; plan: StoredPlan | null;
};
export function hasRecoverableWork(plan: RecoverablePlan | null | undefined) {
  return Boolean(plan && (plan.configuration?.state === "blocked" || plan.actionPlan || plan.preview || plan.visualDraft || plan.linearDraft || plan.orderDraft));
}

/** Clarifications may preserve a draft, but an explicitly new objective must not
 * inherit its old request, target, or decisions. Previous snapshots stay in history. */
export function retainedPlanForReply(prior: RecoverablePlan | undefined, reply: { saved?: boolean; token?: string; actionPlan?: unknown; preview?: unknown; replacePlan?: boolean }) {
  return !reply.replacePlan && !reply.saved && !reply.token && !reply.actionPlan && !reply.preview && hasRecoverableWork(prior) ? prior : undefined;
}

/**
 * The plan stored after a reply. A plan kept from an earlier turn (retainedPlanForReply) keeps its own request and its
 * own message: an answer given since is in the history, never written into the plan, so a later reference to "the plan"
 * reads what the plan said, not the newest answer. Production, 16 December: a seven-day request was stored with the
 * next turns' one-hour advice as its message, and "two actions from the plan" quoted that advice as the plan's.
 * A reply that makes new plan content of its own (a configuration, a proposed draft) stores its own message.
 */
export function nextPlanSnapshot(retained: RecoverablePlan | undefined, reply: { message?: string; actionPlan?: ActionPlan; preview?: Preview;
  configuration?: RecoverablePlan["configuration"]; visualDraft?: RecoverablePlan["visualDraft"] }, request: string,
  context: AssistantUIContext | undefined, target?: RecoverablePlan["target"]): RecoverablePlan {
  const ownContent = !retained || reply.actionPlan || reply.preview || reply.configuration || reply.visualDraft;
  return safePlanSnapshot({
    ...retained, version: 1, request: retained?.request ?? request, context, message: ownContent ? reply.message : retained.message,
    ...(reply.actionPlan ? { actionPlan: reply.actionPlan } : {}),
    ...(reply.preview ? { preview: reply.preview } : {}),
    ...(target ? { target } : {}),
    ...(reply.configuration ? { configuration: reply.configuration } : {}),
    ...(reply.visualDraft ? { visualDraft: reply.visualDraft } : {}),
  });
}

/** A whitelist at the envelope boundary plus recursive secret-key rejection.
 * Display text is untrusted user/model content, never evidence of execution. */
export function safePlanSnapshot(input: RecoverablePlan): RecoverablePlan {
  const allowed = { version: 1, request: input.request, context: input.context, message: input.message,
    configuration: input.configuration, actionPlan: input.actionPlan, preview: input.preview, target: input.target, visualDraft: input.visualDraft,
    linearDraft: input.linearDraft, orderDraft: input.orderDraft };
  const json = JSON.stringify(allowed, (key, value) =>
    /^(token|pendingToken|publicationApproval|authorization|password|api_key|secret|credentials|signedUrl)$/i.test(key) ? undefined : value);
  if (new TextEncoder().encode(json).length > 524288) throw new Error("Plani është tepër i madh për ruajtje.");
  return JSON.parse(json);
}
/** Bound descriptive recovery input separately from the durable snapshot.
 * Large drafts remain reviewable but must be narrowed before another model turn. */
export function modelPlanContext(plan: RecoverablePlan, preferences: PlanningPreferences = {}) {
  // The plan as the model reads it: its request and its stored work, never a message. A message is the text of one
  // reply, which the history already carries in its place; kept here it outlives the history and can pair a plan with
  // a reply it never gave (snapshots stored before nextPlanSnapshot hold the latest reply, even an old question) or
  // keep an old question alive after the history has moved on. Leaving it out needs no rewrite of stored snapshots.
  const { message: _message, ...described } = safePlanSnapshot(plan);
  void _message;
  const context = { ...described, planningPreferences: preferences };
  if (new TextEncoder().encode(JSON.stringify(context)).length > 64000)
    throw new Error("Plani i rikthyer është tepër i madh për një kërkesë. Rishikoje dhe nis një bisedë me një pjesë më të vogël.");
  return context;
}
export function planningPreferences(raw: unknown): PlanningPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Zgjedhje të pavlefshme.");
  const entries = Object.entries(raw);
  if (entries.length > 100 || entries.some(([key, value]) => !/^[a-zA-Z0-9_-]{1,80}$/.test(key) || !["included", "deferred"].includes(String(value))))
    throw new Error("Zgjedhje të pavlefshme.");
  return Object.fromEntries(entries) as PlanningPreferences;
}
export function modelHistory(messages: StoredMessage[]) {
  return messages.filter(m => m.kind !== "interrupted").slice(-8).map(m => ({
    role: m.role, content: m.kind === "backend_outcome" ? `Njoftim historik i serverit (jo leje për veprim të ri): ${m.content}` : m.kind === "notice" ? `Njoftim i platformës për mesazhet e paketës: ${m.content}` : m.content,
  })).map(m => ({ ...m, content: m.content.slice(0, 12000) }));
}
