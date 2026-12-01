import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { readStoredConversationState } from "@/lib/orchestration/stored-state";
import { inboxHistory, type InboxHistoryMessage } from "./inbox-history";
import { isAcceptedDelivery } from "./delivery-status";
import { processConversationMessage } from "./process-conversation-message";
import { prepareWorkflowReply, type WorkflowJob } from "./workflow-queue";

/** Why the database closed a wait without the Agent writing (begin_knowledge_resume), as tracking points. */
const closedPoints: Record<string, string> = {
  answered_by_staff: "answered_by_staff", window_closed: "window_closed", cancelled: "cancelled",
  already_settled: "already_settled", link_missing: "link_missing", not_answered: "not_answered",
};

type Resume = { linkId: string; requestId: string; question: string; answer: string; scope: "business" | "customer"; customerMessage: string | null; conversationId: string };
function resumeOf(value: unknown): Resume | { closed: string } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.closed === "string") return { closed: v.closed };
  return typeof v.linkId === "string" && typeof v.requestId === "string" && typeof v.question === "string" && typeof v.answer === "string"
    && (v.scope === "business" || v.scope === "customer") && typeof v.conversationId === "string"
    && (v.customerMessage === null || v.customerMessage === undefined || typeof v.customerMessage === "string")
    ? { linkId: v.linkId, requestId: v.requestId, question: v.question, answer: v.answer, scope: v.scope, customerMessage: (v.customerMessage as string | null | undefined) ?? null, conversationId: v.conversationId }
    : null;
}

/**
 * The queue's resume job for one chat that waited on a question the owner has now answered. The database first checks
 * what must hold for the Agent to write (still waiting, conversation active with automatic replies, no staff reply since
 * the question, the channel's window open); then one turn reads the latest conversation, never the original message
 * replayed, and either answers or writes nothing when the customer no longer needs it. The wait closes with the turn.
 */
export async function handleKnowledgeResume(job: WorkflowJob): Promise<{ skipped: string } | void> {
  const db = createServiceSupabase();
  const { data, error } = await db.rpc("begin_knowledge_resume", { p_business: job.business_id, p_job: job.id, p_token: job.lease_token });
  if (error) throw new Error(`knowledge_resume_unavailable:${error.message}`);
  const resume = resumeOf(data);
  if (!resume) throw new Error("knowledge_resume_invalid");
  if ("closed" in resume) {
    await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.knowledge_resume", mode: "live",
      conversationId: job.conversation_id ?? undefined, point: closedPoints[resume.closed] ?? "link_missing", ref: `job:${job.id}` }]);
    return { skipped: `knowledge_${resume.closed}` };
  }
  const conversationId = resume.conversationId;
  const [stateRead, historyRead, outboundRead] = await Promise.all([
    db.from("conversation_states").select("collected,revision").eq("conversation_id", conversationId).eq("business_id", job.business_id).maybeSingle(),
    db.from("messages").select("body,direction,source,sent_via,delivery_status,external_message_id")
      .eq("business_id", job.business_id).eq("conversation_id", conversationId)
      .or("and(direction.eq.inbound,source.eq.customer),and(direction.eq.outbound,delivery_status.in.(sent,delivered,read),source.in.(agent,staff))")
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(10),
    db.from("messages").select("body,source,delivery_status").eq("business_id", job.business_id).eq("conversation_id", conversationId)
      .eq("direction", "outbound").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (stateRead.error || !stateRead.data || historyRead.error || outboundRead.error) throw new Error("knowledge_resume_context_unavailable");
  const revision = Number(stateRead.data.revision ?? 0);
  const state = readStoredConversationState(stateRead.data.collected ?? {}, { businessId: job.business_id, conversationId, revision });
  state.recentMessages = inboxHistory((historyRead.data ?? []) as InboxHistoryMessage[], new Set()).messages;
  const lease = { jobId: job.id, leaseToken: job.lease_token, conversationId, revision };
  const canAct = async () => {
    const [{ data: current, error: readError }, { data: business, error: businessError }] = await Promise.all([
      db.from("conversations").select("status,auto_reply").eq("id", conversationId).eq("business_id", job.business_id).maybeSingle(),
      db.from("businesses").select("auto_reply").eq("id", job.business_id).maybeSingle(),
    ]);
    return !readError && !businessError && current?.status === "active" && Boolean(current.auto_reply ?? business?.auto_reply ?? false);
  };
  const last = outboundRead.data;
  const turn = await processConversationMessage({
    businessId: job.business_id, message: "", hasPhoto: false, source: job.payload.channel, state,
    conversationKey: conversationId, processTransport: lease, bookingGuard: lease, canAct,
    customerIdentity: { conversationId, instagramParticipantId: job.participant_id, instagramConnectionId: job.connection_id, channel: job.payload.channel },
    deliveredReply: last?.source === "agent" && isAcceptedDelivery(last.delivery_status) ? last.body : null,
    previousResponseId: null,
    // Relevance of the knowledge read for this reply: what the customer asked, never read as a new message.
    groundingHint: [resume.customerMessage, resume.question].filter(Boolean).join("\n"),
    knowledgeResume: { linkId: resume.linkId, question: resume.question, answer: resume.answer, scope: resume.scope, customerMessage: resume.customerMessage },
  });
  await prepareWorkflowReply(job, conversationId, revision, turn);
  const answered = turn.knowledgeResume?.answered === true;
  await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.knowledge_resume", mode: "live", conversationId,
    point: answered ? "answered" : "superseded", reason: resume.scope, ref: `request:${resume.requestId}` }]);
  if (!answered) return { skipped: "knowledge_superseded" };
}
