import { semanticConversationTitle } from "@/lib/conversations/semantic-title";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { observeLabTurn } from "@/lib/chat-lab/observation";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { decryptSecret, encryptSecret } from "@/lib/crypto/tokens";
import { readStoredConversationState } from "@/lib/orchestration/stored-state";
import { digest } from "@/lib/orchestration/definition";
import { processConversationMessage } from "@/lib/conversations/process-conversation-message";
import type { TestChatResult } from "../test-chat/types";
import { notifyOwnersOfKnowledgeGap, recordedGap } from "@/lib/conversations/knowledge-requests";
import { recordCapabilityEvents } from "@/lib/tracking/events";
export type PanelScope = { businessId: string; userId: string; streamId: string };
/** Same coordinator and effect guards as inbound. No browser checkpoints or Meta sends. */
export async function runPanelChat(scope: PanelScope) {
  const db = createServiceSupabase();
  const started = Date.now();
  let processed = 0;
  for (let count = 0; count < 10 && Date.now() - started < 45000; count++) {
    const { data, error } = await db.rpc("claim_panel_chat", { p_business: scope.businessId, p_user: scope.userId, p_stream: scope.streamId });
    if (error) throw new Error("Real chat queue unavailable");
    const job = data?.[0];
    if (!job) return processed;
    try {
      if (job.operation_kind !== "panel" || job.business_id !== scope.businessId || job.operator_user_id !== scope.userId || job.test_stream_id !== scope.streamId) throw new Error("Panel identity mismatch");
      const [conversation, saved, outbound] = await Promise.all([
        db.from("conversations").select("id,status,auto_reply,openai_previous_response_id,participant_username").eq("id", job.conversation_id).eq("business_id", scope.businessId).eq("panel_user_id", scope.userId).eq("panel_stream_id", scope.streamId).eq("channel", "panel").single(),
        db.from("conversation_states").select("collected,revision").eq("conversation_id", job.conversation_id).eq("business_id", scope.businessId).single(),
        db.from("workflow_inbound_queue").select("reply,payload,result_ciphertext").eq("conversation_id", job.conversation_id).eq("business_id", scope.businessId).eq("operation_kind", "panel").eq("status", "sent").order("client_sequence", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (conversation.error || saved.error || outbound.error || conversation.data.status !== "active" || !conversation.data.auto_reply) throw new Error("Panel conversation unavailable");
      const state = readStoredConversationState(saved.data.collected, { businessId: scope.businessId, conversationId: job.conversation_id, revision: saved.data.revision });
      // A silent result is the latest completed turn, but the earlier text remains the last delivered reply.
      const delivered = outbound.data?.reply == null && state.runtime?.catalogPresentation
        ? await db.from("workflow_inbound_queue").select("reply").eq("conversation_id", job.conversation_id)
          .eq("business_id", scope.businessId).eq("operation_kind", "panel").eq("status", "sent")
          .not("reply", "is", null).order("client_sequence", { ascending: false }).limit(1).maybeSingle()
        : outbound;
      if (delivered.error) throw new Error("Panel delivery history unavailable");
      const observation = observeLabTurn(await isPlatformAdmin(scope.userId));
      const turn = await processConversationMessage({
        onTrace: observation.onTrace,
        mode: "production", source: "panel", businessId: scope.businessId,
        // The Instagram account given in Inputs is read like the account a prospect named.
        prospectSender: conversation.data.participant_username,
        message: job.payload.message, hasPhoto: false,
        state,
        previousResponseId: conversation.data.openai_previous_response_id,
        deliveredReply: delivered.data?.reply ?? null,
        processTransport: { jobId: job.id, leaseToken: job.lease_token, conversationId: job.conversation_id, revision: saved.data.revision },
      });
      const result: TestChatResult = { ...turn, labObservation: observation.finish(), session: "", turns: job.client_sequence + 1, autoReplyEnabled: true };
      let previousTitle: string | undefined;
      try { previousTitle = outbound.data?.result_ciphertext ? JSON.parse(decryptSecret(outbound.data.result_ciphertext)).conversationTitle : undefined; }
      catch { /* Title metadata cannot interrupt a customer turn. */ }
      const generatedTitle = !previousTitle && job.client_sequence < 6
        ? await semanticConversationTitle(scope.businessId, [
          ...(outbound.data?.payload?.message ? [{ role: "user", content: String(outbound.data.payload.message) }, { role: "assistant", content: outbound.data.reply ?? "" }] : []),
          { role: "user", content: job.payload.message }, { role: "assistant", content: turn.reply },
        ]) : null;
      if (previousTitle || generatedTitle) result.conversationTitle = previousTitle ?? generatedTitle!;
      if (turn.nextState.runtime) {
        const checkpoint = turn.processCheckpoint;
        const snapshot = turn.nextState.runtime;
        if (!checkpoint || snapshot.mode !== "live" || snapshot.businessId !== scope.businessId || snapshot.conversationId !== job.conversation_id
          || checkpoint.event.businessId !== scope.businessId || checkpoint.event.conversationId !== job.conversation_id
          || checkpoint.expectedRevision !== snapshot.revision - 1) throw new Error("Invalid panel process checkpoint");
        if (turn.suspended && (!turn.knowledgeGap || checkpoint.targetIds.length || turn.handoff)) throw new Error("Invalid suspended panel turn");
        if (turn.noReply && (turn.reply || checkpoint.targetIds.length || turn.knowledgeGap || turn.knowledgeResume || turn.suspended || turn.handoff || turn.escalation || turn.productPhotos?.length))
          throw new Error("Invalid silent panel turn");
        const committed = await db.rpc("finish_process_panel_chat", { p_id: job.id, p_token: job.lease_token,
          p_revision: checkpoint.expectedRevision, p_state: snapshot, p_event: checkpoint.event.id, p_event_hash: digest(checkpoint.event),
          p_reply: turn.suspended || turn.noReply ? null : turn.reply, p_targets: checkpoint.targetIds, p_result: encryptSecret(JSON.stringify(result)),
          p_handoff: Boolean(turn.handoff && !turn.advisoryHandoff),
          ...(turn.knowledgeGap ? { p_gap: { question: turn.knowledgeGap.question, requestId: turn.knowledgeGap.requestId, ...(turn.knowledgeGap.more?.length ? { more: turn.knowledgeGap.more.slice(0, 3) } : {}) }, p_acknowledged: turn.knowledgeGap.acknowledged } : {}) });
        if (committed.error) {
          if (generatedTitle) await recordSystem("assistant.conversation_title", "failed", { businessId: scope.businessId, reason: "storage:failed", ref: scope.streamId });
          throw new Error("Panel process result commit failed");
        }
        if (generatedTitle) await recordSystem("assistant.conversation_title", "stored", { businessId: scope.businessId, ref: scope.streamId });
        if (turn.noReply) await recordCapabilityEvents((turn.capabilityEvents ?? []).map(event => ({ ...event, businessId: scope.businessId, mode: "live" as const })));
        // Committed: the question the Agent could not answer waits for the owner, as in a real conversation.
        const gap = turn.knowledgeGap ? recordedGap(committed.data) : null;
        if (turn.knowledgeGap && gap && !await notifyOwnersOfKnowledgeGap(scope.businessId, job.conversation_id, { requestId: gap.requestId, question: turn.knowledgeGap.question,
          acknowledged: turn.knowledgeGap.acknowledged, handoff: turn.knowledgeGap.handoff, suspended: turn.suspended === true }).catch(() => false))
          await recordCapabilityEvents([{ businessId: scope.businessId, capability: "customer.knowledge_gap", mode: "live", conversationId: job.conversation_id,
            point: "notify_failed", ref: `request:${gap.requestId}` }]);
        processed++;
        continue;
      }
      throw new Error("Native panel checkpoint required");
    } catch (error) {
      // The cause is recorded (Shëndeti i Agjentit), never only lost in a retry.
      await recordSystem("system.panel_chat", "retrying", { businessId: scope.businessId, reason: stepFailure("system.panel_chat", "turn", error, `job:${job.id}`), ref: `job:${job.id}` })
        .catch(() => undefined);
      // Retry the same job with a fresh lease. Workflow action keys remain stable
      // if an effect committed before the transcript receipt was lost.
      await db.from("workflow_inbound_queue").update({ leased_until: new Date(Date.now() + 30000).toISOString(), error: "Përpunimi nuk u konfirmua. Po kontrollojmë të njëjtën kërkesë." })
        .eq("id", job.id).eq("lease_token", job.lease_token).eq("status", "processing").throwOnError();
      return processed;
    }
  }
  return processed;
}
