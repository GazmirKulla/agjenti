import { semanticConversationTitle } from "./semantic-title";
import { recordSystem } from "@/lib/tracking/system-events";
import { withAiUsage } from "@/lib/ai/usage";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { decryptSecret } from "@/lib/crypto/tokens";
import { encryptSecret } from "@/lib/crypto/tokens";
import type { TestChatInput, TestChatResult } from "@/lib/agents/test-chat/types";
import type { NormalizedIncomingMessage } from "@/lib/instagram/types";
import { isMetaDashboardTestMessage } from "@/lib/instagram/parse-webhook";
import { channelAdapter } from "./channel";
import { sendReplyWithPhotos } from "./reply-photos";
import { instagramBold } from "@/lib/instagram/bold-text";
import { instagramReplyWindow, isInstagramMessagingWindowOpen } from "@/lib/instagram/window";
import { markInstagramTokenRejected } from "@/lib/instagram/token-health";
import { InboundPersistenceError } from "./inbound-persistence-error";
import { modelFailureCode } from "@/lib/orchestration/reading-failure";
import { isIsolatedExecution, refuseIsolatedEffect } from "@/lib/runtime/execution-context";
import { testInputBatch } from "./message-batch";
import { handleInboundMessage } from "./handle-inbound";
import { handleKnowledgeResume } from "./knowledge-resume";
import { replyMedia, type WorkflowJob } from "./workflow-reply";
import { notifyStaffOfUnansweredCustomer, notifyStaffOfUnconfirmedReply } from "./escalation";

/**
 * How long the customer waited: from their message (the first one of a batch) to the provider's receipt of the reply,
 * the batching pause included. None for a reply after the owner answered a question, which waited for a person.
 */
export function replyLatency(job: Pick<WorkflowJob, "payload" | "knowledge_link_id">, now = Date.now()): number | undefined {
    if (job.knowledge_link_id) return undefined;
    const received = new Date(job.payload?.timestamp as unknown as string | Date).getTime();
    return Number.isFinite(received) && now >= received ? Math.round(now - received) : undefined;
}
export async function enqueueWorkflowMessage(message: NormalizedIncomingMessage) {
    if (isIsolatedExecution()) refuseIsolatedEffect("background_job", "workflow_queue");
    if (isMetaDashboardTestMessage(message))
        return false;
    const db = createServiceSupabase();
    const adapter = channelAdapter(message.channel);
    const { data: connection, error } = await db.from(adapter.table).select("id,business_id").eq(adapter.account, message.contextMetadata?.[adapter.metadata]).eq("status", "connected").maybeSingle();
    if (error)
        throw new Error("Queue connection lookup failed");
    if (!connection)
        return false;
    // Messages that follow one another wait for each other in the database (workflow_fragment_window), by time alone.
    const { error: insertError } = await db.from("workflow_inbound_queue").upsert({ business_id: connection.business_id, channel: message.channel, connection_id: connection.id, participant_id: message.externalParticipantId, external_id: message.externalMessageId, payload: message }, { onConflict: "connection_id,external_id", ignoreDuplicates: true });
    if (insertError)
        throw new Error("Queue persistence failed");
    return true;
}
async function sendPrepared(job: WorkflowJob) {
    const db = createServiceSupabase();
    const adapter = channelAdapter(job.payload.channel);
    const { data: connection, error } = await db.from(adapter.table).select(job.payload.channel === "whatsapp" ? "phone_number_id,access_token_ciphertext,status" : "ig_user_id,access_token_ciphertext,status").eq("id", job.connection_id).eq("business_id", job.business_id).maybeSingle();
    if (error || !connection || connection.status !== "connected")
        throw new Error("Connection unavailable");
    const token = decryptSecret(connection.access_token_ciphertext);
    if (!job.process_runtime && job.operation_kind !== "staff") throw new Error("Legacy agent output cannot be delivered");
    const { data: claimed, error: claimError } = await db.rpc("begin_workflow_send", { p_id: job.id, p_token: job.lease_token });
    if (claimError)
        throw new Error("Send lease lost");
    if (!claimed) return; // A staff takeover can discard prepared output atomically.
    job.status = "sending";
    let humanAgent: { lastInboundAt: string } | undefined;
    if (job.operation_kind === "staff" && job.payload.channel === "instagram") {
        const { data: conversation, error: lookupError } = await db.from("conversations").select("last_inbound_at")
            .eq("id", job.conversation_id).eq("business_id", job.business_id).maybeSingle();
        if (lookupError || !conversation?.last_inbound_at) throw new Error("Conversation window unavailable");
        humanAgent = { lastInboundAt: conversation.last_inbound_at };
    }
    const allowed = humanAgent ? instagramReplyWindow(humanAgent.lastInboundAt) !== "closed"
        : isInstagramMessagingWindowOpen(job.payload.timestamp);
    // A staff photo (the business's processed design) goes as an image, with its caption.
    const media = job.operation_kind === "staff" ? (job.payload as { media?: { kind?: unknown; url?: unknown } }).media : undefined;
    const image = media?.kind === "image" && typeof media.url === "string" ? media.url : null;
    // Each part's receipt is persisted before the next provider request; a failed persistence stops the send.
    const onPart = async (part: import("./delivery-status").MessagePart, total: number) => {
        const receipt = { p_job: job.id, p_token: job.lease_token, p_index: part.index, p_total: total, p_body: part.body, p_status: part.status, p_external: part.messageId ?? null, p_error: part.error ?? null };
        for (let attempt = 0; attempt < 2; attempt++) {
            try { const { error } = await db.rpc("record_transport_part", receipt); if (!error) return; }
            catch { /* Retry the idempotent DB receipt, never the external part. */ }
        }
        throw new Error("Part receipt persistence failed; do not resend");
    };
    const target = { accountId: String("phone_number_id" in connection ? connection.phone_number_id : connection.ig_user_id), token: String(token), to: job.participant_id, onPart, ...(humanAgent ? { humanAgent } : {}) };
    const photos = job.operation_kind !== "staff" ? replyMedia(job.reply_media) : null;
    // *bold* (the agent's, or the business's own from the Inbox, often a suggestion) is shown on Instagram only as
    // bold letters, as WhatsApp shows it itself; the stored message keeps the marks.
    const body = job.payload.channel === "instagram" ? instagramBold(job.reply ?? "") : job.reply ?? "";
    const sent = allowed
      ? await (image ? adapter.sendImage({ ...target, url: image, caption: job.reply })
        : photos ? sendReplyWithPhotos({ ...target, channel: job.payload.channel, body, photos })
        : adapter.send({ ...target, body }))
      : { ok: false as const, error: "Dritarja 24-orëshe ka mbaruar." };
    const confirmed = sent.ok && typeof sent.messageId === "string" && Boolean(sent.messageId.trim());
    // Meta rejected the token: the connection stops showing as connected and the owner is asked to reconnect.
    const tokenRejected = !sent.ok && "code" in sent && sent.code === "token_revoked";
    if (tokenRejected && job.payload.channel !== "whatsapp")
        await markInstagramTokenRejected(db, { id: job.connection_id, businessId: job.business_id }, "send").catch(() => console.error("[workflow send] token state not saved"));
    const receipt = { p_id: job.id, p_token: job.lease_token, p_ok: confirmed,
        p_external: confirmed && sent.ok ? sent.messageId! : null,
        p_error: confirmed ? null : sent.ok ? "Provider receipt missing" : sent.error };
    // A lost database response may follow a committed receipt. Retry the
    // idempotent receipt transaction, never the provider request.
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const { error: finishError } = await db.rpc("finish_workflow_send", receipt);
            if (!finishError) {
                // The customer's reply, once its receipt is stored. Staff messages are not the agent's.
                if (job.operation_kind !== "staff") await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.reply", mode: "live",
                    point: confirmed ? "sent" : "failed", reason: confirmed ? undefined : !allowed ? "window_closed" : sent.ok ? "receipt_missing" : tokenRejected ? "token_rejected" : "provider_error",
                    conversationId: job.conversation_id ?? undefined, ref: `job:${job.id}`, durationMs: replyLatency(job) }]);
                // The stored receipt of an unconfirmed reply paused the conversation: the owners are told.
                if (job.operation_kind !== "staff" && !confirmed) await tellOwners(job, "send_failed", notifyStaffOfUnconfirmedReply);
                return;
            }
        } catch { /* Retry receipt persistence only; sending is never replayed. */ }
    }
    throw new Error("Send receipt unavailable");
}
/** The claim gives up on a customer's message once it has been tried this many times (claim_workflow_transport). */
const MAX_ATTEMPTS = 3;
/** This failed attempt was the last one for a customer's message: the next claim marks it failed. */
export const finalAttempt = (job: Pick<WorkflowJob, "attempts" | "operation_kind">) =>
    (job.operation_kind ?? "inbound") === "inbound" && (job.attempts ?? 0) >= MAX_ATTEMPTS;
/** Tells the owners in the panel that the Agent stopped in this conversation, and records whether they were told. */
async function tellOwners(job: WorkflowJob, reason: "reply_failed" | "send_failed", notify: typeof notifyStaffOfUnansweredCustomer) {
    const told = await notify(job.business_id, job.conversation_id ?? null, job.id).then(owners => owners ? "notified" : "no_owner", () => "notify_failed" as const);
    await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.escalation", mode: "live", conversationId: job.conversation_id ?? undefined, ref: `job:${job.id}`,
        point: told === "notified" ? "notified" : "notify_failed", reason: told === "notified" ? reason : told }]);
}
/**
 * MF-65: a customer's message that got no reply after every attempt is recorded as failed with its cause, and the
 * owners are told in the panel, so the customer is never left unanswered with no one aware.
 */
async function reportUnanswered(job: WorkflowJob, cause: string) {
    const conversationId = job.conversation_id ?? undefined;
    await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.reply", point: "failed", mode: "live", reason: cause, conversationId, ref: `job:${job.id}` }]);
    await tellOwners(job, "reply_failed", notifyStaffOfUnansweredCustomer);
}
export async function runWorkflowQueue(maxJobs = 10, testScope?: { businessId: string; userId: string; streamId: string }) {
    const db = createServiceSupabase();
    let processed = 0;
    const started = Date.now();
    let attempts = 0;
    while (attempts < maxJobs && Date.now() - started < 45000) {
        // Transport safety applies to every tenant, independently of workflow rollout.
        // Explicit protocol opt-in: old deployments must not consume new batches.
        // No fallback to the legacy claim if SQL has not been deployed yet.
        const { data, error } = await db.rpc("claim_workflow_transport", {
            p_businesses: testScope ? [testScope.businessId] : null,
            p_test_user: testScope?.userId ?? null, p_test_stream: testScope?.streamId ?? null,
            p_fragments: true,
        });
        if (error)
            throw new Error("Queue claim failed");
        const job = data?.[0] as WorkflowJob | undefined;
        if (!job) {
            const { data: delay, error: waitError } = testScope ? await db.rpc("workflow_fragment_wait_ms", {
                p_businesses: testScope ? [testScope.businessId] : null,
                p_test_user: testScope?.userId ?? null, p_test_stream: testScope?.streamId ?? null,
            }) : await db.rpc("workflow_inbound_batch_wait_ms");
            if (waitError) throw new Error("Queue wakeup lookup failed");
            if (typeof delay !== "number" || delay <= 0) break;
            const wait = Math.min(delay, 3000);
            if (Date.now() - started + wait >= 45000) break;
            await new Promise(resolve => setTimeout(resolve, wait));
            continue;
        }
        attempts++;
        try {
            await withAiUsage(job.business_id, async () => {
            if (job.operation_kind === "test") {
                if (!testScope || job.business_id !== testScope.businessId || job.operator_user_id !== testScope.userId || job.test_stream_id !== testScope.streamId) throw new Error("Test transport isolation violation");
                const { executeAgentTestTurn } = await import("@/lib/agents/test-chat/execute-turn");
                const { data: prior, error: priorError } = await db.from("workflow_inbound_queue").select("result_ciphertext,status,payload")
                  .eq("business_id", job.business_id).eq("operator_user_id", job.operator_user_id!).eq("test_stream_id", job.test_stream_id!)
                  .is("batch_parent_id", null).lt("id", job.id).order("id", { ascending: false }).limit(1).maybeSingle();
                if (priorError || prior && (prior.status !== "sent" || !prior.result_ciphertext)) throw new Error("Previous turn unavailable");
                const batch = testInputBatch({ ...job.payload } as unknown as TestChatInput, job);
                const input = batch.input;
                let previousTitle: string | undefined;
                let previousReply = "";
                if (prior) {
                    const previous = JSON.parse(decryptSecret(prior.result_ciphertext)) as TestChatResult;
                    if ("error" in previous) throw new Error("Previous turn failed");
                    input.session = previous.session;
                    previousTitle = previous.conversationTitle;
                    previousReply = previous.reply;
                }
                const result = await executeAgentTestTurn(input, job.operator_user_id!, batch.count);
                let generatedTitle: string | null = null;
                if (!("error" in result)) {
                  if (!previousTitle && result.turns <= 6) generatedTitle = await semanticConversationTitle(job.business_id, [
                    ...(prior?.payload?.message ? [{ role: "user", content: String(prior.payload.message) }, { role: "assistant", content: previousReply }] : []),
                    { role: "user", content: input.message }, { role: "assistant", content: result.reply },
                  ]);
                  if (previousTitle || generatedTitle) result.conversationTitle = previousTitle ?? generatedTitle!;
                }
                const { error } = await db.rpc("finish_test_transport", { p_id: job.id, p_token: job.lease_token, p_result: "error" in result && !result.labObservation ? null : encryptSecret(JSON.stringify(result)), p_error: "error" in result ? result.error : null });
                if (error) {
                  if (generatedTitle) await recordSystem("assistant.conversation_title", "failed", { businessId: job.business_id, reason: "storage:failed", ref: job.test_stream_id! });
                  throw new Error("Test result commit failed");
                }
                if (generatedTitle) await recordSystem("assistant.conversation_title", "stored", { businessId: job.business_id, ref: job.test_stream_id! });
                processed++;
                return;
            }
            let skipped: string | undefined;
            if (job.status !== "prepared" && job.knowledge_link_id) {
                skipped = (await handleKnowledgeResume(job))?.skipped;
            }
            else if (job.status !== "prepared") {
                skipped = (await handleInboundMessage({ ...job.payload, timestamp: new Date(job.payload.timestamp) }, job))?.skipped;
            }
            if (job.status === "prepared")
                await sendPrepared(job);
            // A suspended turn committed without a message (the owner was asked) and was recorded with its commit.
            // A rejoined turn ("queued") is claimed again with the customer's newer messages.
            else if (job.status !== "suspended" && job.status !== "ignored" && job.status !== "queued")
            {
                await db.from("workflow_inbound_queue").update({ status: "ignored", leased_until: null }).eq("id", job.id).eq("lease_token", job.lease_token).eq("status", "processing").throwOnError();
                await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.reply", point: "ignored", reason: skipped ?? "no_reply_prepared", mode: "live",
                    conversationId: job.conversation_id ?? undefined, ref: `job:${job.id}` }]);
            }
            processed++;
            });
        }
        catch (error) {
            // Retain prepared output after a pre-send failure. A send with an unknown result is never replayed.
            const detail = error instanceof InboundPersistenceError ? error.message : "Workflow processing failed";
            await db.from("workflow_inbound_queue").update({ leased_until: new Date(Date.now() + 30000).toISOString(), error: detail }).eq("id", job.id).eq("lease_token", job.lease_token).eq("status", job.status).throwOnError();
            // Each failed attempt is counted; the job is retried and may still be sent.
            const cause = error instanceof InboundPersistenceError ? "persistence_failed" : job.status === "prepared" ? "send_failed" : modelFailureCode(error) ?? "turn_failed";
            if (job.operation_kind !== "staff") await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.reply", point: "attempt_failed", mode: "live",
                reason: cause, conversationId: job.conversation_id ?? undefined, ref: `job:${job.id}` }]);
            if (finalAttempt(job)) await reportUnanswered(job, cause);
        }
    }
    return processed;
}
