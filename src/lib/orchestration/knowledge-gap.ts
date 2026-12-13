import type { loadAgentBehavior } from "@/lib/agents/behavior";
import type { TraceObserver } from "@/lib/conversations/trace";
import type { openKnowledgeRequests } from "@/lib/conversations/knowledge-requests";
import { recordExternalAction } from "@/lib/runtime/execution-context";
import type { composeProcessReply } from "./respond";
import { ReplyUnavailable } from "./reading-failure";
import type { TurnEvent } from "./turn-domains";

type Requests = NonNullable<Awaited<ReturnType<typeof openKnowledgeRequests>>>["offers"];
type Behavior = Awaited<ReturnType<typeof loadAgentBehavior>>;
type Composed = Awaited<ReturnType<typeof composeProcessReply>>;
export type MissingKnowledge = { requests: Requests; handoffMessage: string; mode: Behavior["missingKnowledge"]; staff: boolean };

/**
 * The owner's choice for a question the business's sources do not answer, with the questions already waiting for the
 * owner. Without readable requests there is none, and the reply says it does not have the information, never silent.
 * Without the inbox there is no staff to hand to: the reply waits for the owner instead.
 */
export function missingKnowledge(requests: Requests | null, behavior: Behavior, modules: string[] | null, handoffMessage: string): MissingKnowledge | undefined {
  const staff = !modules || modules.includes("inbox");
  return requests ? { requests, handoffMessage, staff,
    mode: behavior.missingKnowledge === "handoff" && !staff ? "wait" as const : behavior.missingKnowledge } : undefined;
}

type Settle = {
  composed: Composed;
  missing?: MissingKnowledge;
  /** Whether a quote is in what the customer wrote (or said, transcribed). */
  quoted: (quote: string) => boolean;
  resume?: { linkId: string };
  /** Something else the reply must still say: a notice, a process question, a handoff. */
  othersToSay: boolean;
  mode: "live" | "test";
  conversationId: string;
  eventId: string;
  trace?: TraceObserver;
};

/**
 * Applies the owner's choice to the reply's reading of an unanswered question: the acknowledgement (at most once per
 * question in a chat), a silent turn, or a handoff. The reply is changed in place; a reply that would say nothing
 * when something is still to be said is refused.
 */
export function settleKnowledgeGap({ composed, missing, quoted, resume, othersToSay, mode, conversationId, eventId, trace }: Settle) {
  const events: TurnEvent[] = [];
  // The reply's reading counts only with the customer's own words and a request the server offered (or a new one).
  const unanswered = composed.unanswered && missing && quoted(composed.unanswered.evidence)
    && (composed.unanswered.requestId === null || missing.requests.some(request => request.id === composed.unanswered!.requestId)) ? composed.unanswered : undefined;
  if (composed.unanswered && !unanswered)
    events.push({ capability: "customer.knowledge_gap", conversationId, ref: eventId, point: "refused",
      reason: quoted(composed.unanswered.evidence) ? "request_not_offered" : "quote_not_in_message" });
  const toldBefore = Boolean(unanswered?.requestId && missing?.requests.some(request => request.id === unanswered.requestId && request.acknowledgedHere));
  // The business answers later by default; what only its people may decide goes to them (owner's decision, 13 December 2026).
  // An owner who chose to wait silently keeps that choice.
  const staffDecides = missing?.mode === "acknowledge" && missing.staff && unanswered?.staffDecision === true;
  const acknowledgement = missing?.mode === "acknowledge" && unanswered && (staffDecides || !toldBefore) ? unanswered.acknowledgement : "";
  if (acknowledgement) composed.reply = composed.targetIds.length ? `${acknowledgement}\n\n${composed.reply.trim()}` : [composed.reply.trim(), acknowledgement].filter(Boolean).join("\n\n");
  // No message is a valid outcome only when the missing answer was all there was to say and the owner chose to wait
  // (or the customer was already told): no process question, approval, offer, handoff or other notice is left unsaid.
  const quiet = (missing?.mode === "wait" || missing?.mode === "acknowledge") && !composed.reply.trim() && !composed.targetIds.length && !othersToSay;
  // While a question of this customer already waits for the owner, a message that adds nothing to say (an “ok”, a
  // thanks) keeps waiting with them: the owner's answer is the reply. Without that, every composition was refused
  // and the conversation paused after the last attempt (barriera, 2026-12-10).
  const stillWaiting = !resume && !unanswered && Boolean(missing?.requests.some(request => request.waitingHere));
  const suspended = quiet && (Boolean(unanswered) || stillWaiting);
  // A resume whose question the customer no longer needs answered writes nothing; the server closes the wait.
  const resumeAnswered = Boolean(resume) && composed.resumeRelevant === true && Boolean(composed.reply.trim());
  if (resume) trace?.({ stage: "ai", label: "Knowledge resume", data: { linkId: resume.linkId, relevant: composed.resumeRelevant ?? null } });
  if (!composed.reply.trim() && !composed.noReply && !suspended && !(resume && !resumeAnswered)) throw new ReplyUnavailable("empty_process_reply");
  if (resume && !resumeAnswered) composed.reply = "";
  const gapHandoff = Boolean(unanswered) && (missing?.mode === "handoff" || staffDecides);
  if (gapHandoff && mode === "test") recordExternalAction({ kind: "staff.handoff", disposition: "SIMULATED", detail: "process_runtime_no_staff_notification" });
  const knowledgeGap = unanswered && missing ? { question: unanswered.question, requestId: unanswered.requestId, evidence: unanswered.evidence,
    acknowledged: Boolean(acknowledgement), handoff: gapHandoff } : undefined;
  if (knowledgeGap) {
    if (mode === "test") recordExternalAction({ kind: "knowledge.request", disposition: "SIMULATED", detail: suspended ? "no_customer_message" : missing!.mode });
    events.push({ capability: "customer.knowledge_gap", conversationId, ref: eventId,
      point: suspended ? "suspended" : gapHandoff ? "handed_off" : knowledgeGap.acknowledged ? "acknowledged" : "partial" });
  }
  if (stillWaiting && suspended) events.push({ capability: "customer.knowledge_gap", conversationId, ref: eventId, point: "still_waiting" });
  trace?.({ stage: "ai", label: "Missing knowledge", data: { mode: missing?.mode ?? null, offered: missing?.requests.map(request => request.id) ?? [],
    reading: composed.unanswered ? { requestId: composed.unanswered.requestId, accepted: Boolean(unanswered) } : null, acknowledged: Boolean(acknowledgement), toldBefore, suspended } });
  return { knowledgeGap, suspended, resumeAnswered, gapHandoff, events };
}
