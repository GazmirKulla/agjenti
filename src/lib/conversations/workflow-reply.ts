import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import type { NormalizedIncomingMessage } from "@/lib/instagram/types";
import { commitProcessCheckpoint } from "@/lib/orchestration/persistence";
import { isIsolatedExecution, refuseIsolatedEffect } from "@/lib/runtime/execution-context";
import type { AgentTurnResult } from "./process-agent-turn";
import { MAX_REPLY_PHOTOS } from "./reply-photos";
import { recordedGap } from "./knowledge-requests";

/** A row of workflow_inbound_queue as the queue leases it. */
export type WorkflowJob = {
    id: number;
    business_id: string;
    connection_id: string;
    participant_id: string;
    payload: NormalizedIncomingMessage;
    status: string;
    process_runtime?: boolean;
    attempts?: number;
    client_sequence?: number;
    client_request_id?: string;
    lease_token: string;
    reply: string | null;
    conversation_id?: string | null;
    batch_payloads?: NormalizedIncomingMessage[] | null;
    operation_kind?: "inbound" | "staff" | "test";
    operator_user_id?: string;
    test_stream_id?: string;
    /** A resume job: the owner answered a question this chat waited on. Carries no customer message. */
    knowledge_link_id?: string | null;
    /** Photos fixed for a prepared agent reply by attach_workflow_reply_media; sent after its text. */
    reply_media?: { kind: "image"; productId: string; url: string }[] | null;
};
/** The text and targets the transport prepares from a completed turn. */
export function checkpointReply(turn: Pick<AgentTurnResult, "reply" | "suspended" | "noReply" | "knowledgeResume">, targetIds: string[]) {
    if (turn.noReply || turn.suspended || turn.knowledgeResume?.answered === false) return undefined;
    return { text: turn.reply, presentedTargetIds: targetIds };
}

/**
 * The customer wrote again while this turn was being written: when the turn changed nothing yet, it goes back to the
 * queue with the new messages and one reply is written for all of them (rejoin_workflow_batch decides, at most twice).
 * Asked just before the commit. True: nothing of this turn may be used.
 */
export async function rejoinNewerMessages(job: WorkflowJob, conversationId: string): Promise<boolean> {
    const { data, error } = await createServiceSupabase().rpc("rejoin_workflow_batch", { p_id: job.id, p_token: job.lease_token });
    if (error) {
        // Before the migration the turn is committed as it is, as until now.
        if (error.code === "PGRST202" || error.code === "42883") return false;
        throw new Error("Newer messages check failed");
    }
    if (data !== true) return false;
    job.status = "queued";
    await recordCapabilityEvents([{ businessId: job.business_id, capability: "customer.reply", point: "rejoined", reason: "newer_message", mode: "live", conversationId, ref: `job:${job.id}` }]);
    return true;
}

/** The turn's events for recording; a missing-knowledge reading names the customer's message it came from. */
function turnEvents(job: WorkflowJob, turn: AgentTurnResult, gapMessage: string | null) {
    return (turn.capabilityEvents ?? []).map(event => ({ ...event, businessId: job.business_id, mode: "live" as const,
        ...(event.capability === "customer.knowledge_gap" && gapMessage ? { ref: `message:${gapMessage}` } : {}) }));
}
/**
 * Commits the turn and prepares its reply for sending. A suspended turn (nothing to say but the question the owner
 * must answer) commits without a reply: the job ends there and job.status becomes "suspended". gapMessage is the
 * stored customer message a knowledge gap came from. Returns the gap as the database recorded it.
 */
export async function prepareWorkflowReply(job: WorkflowJob, conversationId: string, revision: number, turn: AgentTurnResult, gapMessage: string | null = null) {
    if (isIsolatedExecution()) refuseIsolatedEffect("background_job", "prepare_workflow_reply");
    if (turn.nextState.runtime) {
        const envelope = turn.processCheckpoint;
        const state = turn.nextState.runtime;
        if (!envelope || state.mode !== "live" || state.businessId !== job.business_id || state.conversationId !== conversationId
            || envelope.event.businessId !== job.business_id || envelope.event.conversationId !== conversationId
            || envelope.expectedRevision < revision || state.revision !== envelope.expectedRevision + 1) throw new Error("Invalid process delivery envelope");
        if (turn.suspended && (!turn.knowledgeGap || envelope.targetIds.length || turn.handoff)) throw new Error("Invalid suspended turn");
        if (turn.noReply) {
            if (turn.reply || envelope.targetIds.length || turn.knowledgeGap || turn.knowledgeResume || turn.suspended || turn.handoff || turn.escalation || turn.productPhotos?.length)
                throw new Error("Invalid silent turn");
            const receipt = await commitProcessCheckpoint({ event: envelope.event, expectedRevision: envelope.expectedRevision,
                transition: { state, notices: [], actions: [] }, lease: { jobId: job.id, leaseToken: job.lease_token }, noReply: true });
            job.conversation_id = conversationId;
            job.process_runtime = true;
            job.reply = null;
            job.reply_media = null;
            job.status = "ignored"; // Transport had nothing to deliver. The conversation completed and was committed.
            if (!receipt.replayed) await recordCapabilityEvents(turnEvents(job, turn, gapMessage));
            return null;
        }
        if (turn.knowledgeResume) {
            // Only the queue's own resume job may close its wait, and a resume never asks a process question.
            if (job.knowledge_link_id !== turn.knowledgeResume.linkId || envelope.targetIds.length || turn.knowledgeGap || turn.suspended) throw new Error("Invalid knowledge resume");
            const receipt = await commitProcessCheckpoint({ event: envelope.event, expectedRevision: envelope.expectedRevision,
                transition: { state, notices: [], actions: [] }, lease: { jobId: job.id, leaseToken: job.lease_token },
                reply: checkpointReply(turn, []), resume: { linkId: turn.knowledgeResume.linkId } });
            if (!receipt.replayed) await recordCapabilityEvents((turn.capabilityEvents ?? []).map(event => ({ ...event, businessId: job.business_id, mode: "live" as const })));
            job.conversation_id = conversationId;
            job.process_runtime = true;
            if (!turn.knowledgeResume.answered) return null; // Nothing to send; the job ends as ignored.
            if (receipt.replayed) {
                const { data, error } = await createServiceSupabase().from("workflow_inbound_queue").select("reply,status")
                    .eq("id", job.id).eq("business_id", job.business_id).eq("lease_token", job.lease_token).maybeSingle();
                if (error || data?.status !== "prepared" || typeof data.reply !== "string") throw new Error("Process reply receipt unavailable");
                job.reply = data.reply;
            } else job.reply = turn.reply;
            job.reply_media = null;
            job.status = "prepared";
            return null;
        }
        const gap = turn.knowledgeGap ? { question: turn.knowledgeGap.question, requestId: turn.knowledgeGap.requestId, message: gapMessage,
            acknowledged: turn.knowledgeGap.acknowledged, handoff: turn.knowledgeGap.handoff, ...(turn.knowledgeGap.more?.length ? { more: turn.knowledgeGap.more } : {}) } : undefined;
        const receipt = await commitProcessCheckpoint({ event: envelope.event, expectedRevision: envelope.expectedRevision,
            transition: { state, notices: [], actions: [] }, lease: { jobId: job.id, leaseToken: job.lease_token },
            reply: checkpointReply(turn, envelope.targetIds), gap });
        if (turn.suspended) {
            // Nothing to send: the database ended the job with the checkpoint. Recorded once, never on a replay; the
            // customer's message is named so Shëndeti opens the conversation on it.
            if (!receipt.replayed) await recordCapabilityEvents([...turnEvents(job, turn, gapMessage), { businessId: job.business_id, capability: "customer.reply",
                point: "suspended", reason: "awaiting_knowledge", mode: "live", conversationId, ref: gapMessage ? `message:${gapMessage}` : `job:${job.id}` }]);
            job.conversation_id = conversationId;
            job.process_runtime = true;
            job.reply = null;
            job.status = "suspended";
            return recordedGap(receipt.gap);
        }
        // On replay the database's prepared text is authoritative, not regenerated prose.
        if (receipt.replayed) {
            const { data, error } = await createServiceSupabase().from("workflow_inbound_queue").select("reply,status,reply_media")
                .eq("id", job.id).eq("business_id", job.business_id).eq("lease_token", job.lease_token).maybeSingle();
            if (error || data?.status !== "prepared" || typeof data.reply !== "string") throw new Error("Process reply receipt unavailable");
            job.reply = data.reply;
            job.reply_media = replyMedia(data.reply_media);
        } else {
            // Committed just now (never on a replay): what this turn started and ended.
            await recordCapabilityEvents(turnEvents(job, turn, gapMessage));
            job.reply = turn.reply;
            job.reply_media = turn.productPhotos?.length ? await attachReplyMedia(job, turn.productPhotos.map(photo => ({ productId: photo.productId, url: photo.url }))) : null;
        }
        job.conversation_id = conversationId;
        job.process_runtime = true;
        job.status = "prepared";
        return recordedGap(receipt.gap);
    }
    throw new Error("Native process checkpoint required");
}
/** Only well-formed photos fixed by the database are sent; anything else sends the reply as text. */
export function replyMedia(value: unknown): WorkflowJob["reply_media"] {
    if (!Array.isArray(value) || !value.length || value.length > MAX_REPLY_PHOTOS) return null;
    const items = value.filter((item): item is { kind: "image"; productId: string; url: string } => Boolean(item) && typeof item === "object"
        && item.kind === "image" && typeof item.productId === "string" && typeof item.url === "string" && /^https:\/\/\S+$/.test(item.url));
    return items.length === value.length ? items : null;
}
/**
 * The database checks each photo is one of that active product's own photos. Without its confirmation the reply
 * goes as text.
 */
async function attachReplyMedia(job: WorkflowJob, photos: { productId: string; url: string }[]) {
    const { data, error } = await createServiceSupabase().rpc("attach_workflow_reply_media", {
        p_business: job.business_id, p_job: job.id, p_token: job.lease_token, p_products: photos.slice(0, MAX_REPLY_PHOTOS),
    });
    return error ? null : replyMedia(data);
}
