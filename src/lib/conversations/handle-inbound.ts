import { escalationMessage } from "./escalation-message";
import { productInterestEvents, recordProductInterest, recordTurnInterest } from "./product-interest";
import { reviewMarketingPreference } from "@/lib/campaigns/preference";
import { notifyStaffOfUnhappyCustomer } from "./escalation";
import { notifyOwnersOfKnowledgeGap } from "./knowledge-requests";
import { readCustomerInterest } from "./interest-reading";
import { messageWithVoice, transcribeMessageMedia } from "./voice-media";
import { loadAgentBehavior } from "@/lib/agents/behavior";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { sharedMediaTurnContext } from "./shared-media-context";
import { findOwnInstagramPosts } from "@/lib/instagram/media";
import { initialSnapshot } from "@/lib/orchestration/contracts";
import { INBOX_HISTORY_LIMIT, inboxHistory, type InboxHistoryMessage } from "./inbox-history";
import { readStoredConversationState } from "@/lib/orchestration/stored-state";
import { isAcceptedDelivery } from "./delivery-status";
import { inboundBatch } from "./message-batch";
import { randomUUID } from "node:crypto";
import { InboundPersistenceError } from "./inbound-persistence-error";
import { prepareWorkflowReply, type WorkflowJob } from "./workflow-reply";
import { processConversationMessage } from "./process-conversation-message";
import type { AgentTurnResult } from "./process-agent-turn";
import { decryptSecret } from "@/lib/crypto/tokens";
import { channelAdapter } from "./channel";
import { isMetaDashboardTestMessage } from "@/lib/instagram/parse-webhook";
import { fetchInstagramUserProfile, type InstagramUserProfile } from "@/lib/instagram/user-profile";
import { avatarIsStale, refreshInstagramParticipantAvatar } from "./participant-avatar";
import { replyTargetFrom } from "./reply-target";
import { recordMessageReferral } from "./referrals";
import { referenceFeatures } from "./reference-features";
import { affectedInstances, messageChangeOf } from "./message-corrections";
import { buildTurnReferences, type TurnReferences } from "./turn-references";
import type { NormalizedIncomingMessage } from "@/lib/instagram/types";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isIsolatedExecution, refuseIsolatedEffect } from "@/lib/runtime/execution-context";
import { runAiReaction } from "./ai-reaction-runtime";
import { hasUnfinishedWork } from "./ai-reaction-decision";
import {
  type ConversationStatePayload,
} from "@/lib/workflows/engine";
import { isUniqueViolation } from "@/lib/supabase/errors";

type ConnectionRow = {
  id: string;
  business_id: string;
  ig_user_id?: string;
  phone_number_id?: string;
  access_token_ciphertext: string;
  status: string;
};

type Db = ReturnType<typeof createServiceSupabase>;
type Adapter = ReturnType<typeof channelAdapter>;
type Batch = ReturnType<typeof inboundBatch>;
/** The receiving account and what the turn needs from it. */
type Receiver = { conn: ConnectionRow; businessId: string; businessAutoReply: boolean | null | undefined; accessToken: string };
type OpenConversation = { id: string; status?: string; auto_reply?: boolean | null; openai_previous_response_id?: string | null; participant_avatar_checked_at?: string | null };
/** The conversation this message belongs to: the open one it continues, or one opened for it. */
type Conversation = { id: string; open: OpenConversation | null; createdFresh: boolean };
/** What storing the turn's customer messages produced. */
type Stored = {
  /** The last stored customer message: the one an AI reaction answers. */
  reactionMessageId: string | null;
  /** Every stored customer message of this turn, in order: an escalation points at the one the customer's words came from. */
  storedInbound: { id: string; text: string }[];
  /** Stored customer messages with a voice message or video, transcribed before the agent reads the turn. */
  voiceMessageIds: string[];
  /** Stored customer photos of this turn, as the conversation photo ids staff and orders use. */
  photoIds: string[];
  onlyMarketingWithdrawal: boolean;
};

async function alreadyHandled(externalId: string): Promise<boolean> {
  const supabase = createServiceSupabase();
  const { data } = await supabase
    .from("webhook_events")
    .select("id")
    .eq("external_event_id", externalId)
    .maybeSingle();
  return Boolean(data?.id);
}

/** Why an incoming message got no reply from the agent, as a code for Shëndeti i Agjentit. */
export type NoReplyReason = "meta_test" | "account_missing" | "already_handled" | "unknown_account" | "token_unreadable" | "no_conversation"
  | "duplicate" | "marketing_preference" | "auto_reply_off" | "conversation_paused" | "conversation_closed" | "message_change_stale";
type Skipped = { skipped: NoReplyReason };
const skipped = (value: object): value is Skipped => "skipped" in value;

/**
 * One customer turn from a channel: the receiving account, the conversation, the stored messages, then, when the
 * agent answers, the turn itself and what follows it once committed. Each step below keeps its own failure rule:
 * inside the queue a missing record is retried (thrown), outside it the message is skipped with a reason.
 */
export async function handleInboundMessage(
  message: NormalizedIncomingMessage,
  job?: WorkflowJob,
): Promise<Skipped | void> {
  if (isIsolatedExecution()) refuseIsolatedEffect("webhook", "inbound_delivery");
  const batch = inboundBatch(message, job);
  message = batch.message;
  const adapter = channelAdapter(message.channel);
  const accountId = message.contextMetadata?.[adapter.metadata];
  if (isMetaDashboardTestMessage(message)) return recordMetaTest(message.externalMessageId);
  console.log("[inbound] start", {
    externalMessageId: message.externalMessageId,
    externalParticipantId: message.externalParticipantId,
    textLength: message.text?.length ?? 0,
  });
  if (!accountId) {
    console.warn("[inbound] early return: missing instagramAccountId");
    return { skipped: "account_missing" };
  }
  if (!job && await alreadyHandled(message.externalMessageId)) {
    console.warn("[inbound] early return: alreadyHandled", { externalMessageId: message.externalMessageId });
    return { skipped: "already_handled" };
  }
  const supabase = createServiceSupabase();
  const receiver = await readReceiver(supabase, message, adapter, accountId, job);
  if (skipped(receiver)) return receiver;
  const { conn, businessId } = receiver;
  const sender = await readSender(message, receiver.accessToken);
  const conversation = await openConversation(supabase, message, adapter, receiver, sender, job);
  if (skipped(conversation)) return conversation;
  const conversationId = conversation.id;
  if (message.channel === "instagram" && avatarIsStale(conversation.open?.participant_avatar_checked_at)) {
    await refreshInstagramParticipantAvatar({
      db: supabase, businessId, connectionId: conn.id, participantId: message.externalParticipantId, accessToken: receiver.accessToken, profile: sender.profile,
    }).catch((error) => console.warn("[inbound] avatar refresh failed", error instanceof Error ? error.message : error));
  }
  if (job) {
    const { data: bound, error } = await supabase.rpc("bind_workflow_inbound", {
      p_id: job.id, p_token: job.lease_token, p_conversation: conversationId,
    });
    if (error || bound !== true) throw new Error("Queued conversation binding not confirmed");
    job.conversation_id = conversationId;
  }
  const correlationId = job ? `workflow-job:${job.id}` : randomUUID();
  const stored = await storeInbound(supabase, message, batch, adapter, receiver, conversationId, correlationId, job);
  if (skipped(stored)) return stored;
  if (stored.onlyMarketingWithdrawal) return { skipped: "marketing_preference" }; // Preference acknowledgement is separate; preserve the workflow exactly.
  const declined = agentDeclines(conversation, receiver.businessAutoReply);
  if (declined) {
    // The agent does not read this turn, so a light reading notes buying interest: the conversation is still a lead.
    await noteInterestWithoutAgent(businessId, conversationId, batch.originals.map(original => original.text ?? "").join("\n"));
    return declined;
  }
  const read = await readTurnState(supabase, businessId, conversationId, job);
  // The state may have moved since the change was queued (a later answer, an action started): only a fact still held
  // by an open instance with no action is corrected; otherwise the change is settled with nothing to do.
  const change = messageChangeOf(message.contextMetadata);
  if (change && !affectedInstances(read.state.runtime as Parameters<typeof affectedInstances>[0], change.withdrawnEventIds).free.length) {
    await recordCapabilityEvents([{ businessId, capability: "customer.message_correction", mode: "live", conversationId, point: "ignored", reason: `${change.kind}:stale` }]);
    return { skipped: "message_change_stale" };
  }
  // Direct processor calls can test production routing, but live state commits
  // and sends for shared conversations must always pass through the durable queue.
  if (!job) throw new Error("workflow_queue_required");
  const context = change ? await readTurnContext(supabase, message, batch, receiver, conversationId, read.state, job, [], true)
    : await readTurnContext(supabase, message, batch, receiver, conversationId, read.state, job, stored.storedInbound.map(m => m.id));
  const voice = await readVoice(businessId, conversationId, stored.voiceMessageIds);
  // Capture pre-turn evidence before the coordinator may update/suspend state.
  const reactionHistory = context.history.map(entry => ({ ...entry }));
  const reactionPendingWork = hasUnfinishedWork(context.state);
  const turn = await processConversationMessage({
    onTrace: event => {
      if (event.label === "Conversation coordinator completed") console.info("[inbound] coordinator", {
        ...event.data, correlationId, businessId, conversationId, jobId: job.id,
      });
    },
    deliveredReply: context.deliveredReply,
    mode: "production",
    customerIdentity: { conversationId, instagramParticipantId: message.externalParticipantId, instagramConnectionId: conn.id, channel: message.channel },
    source: message.channel,
    // The Instagram account writing in is read like an account the prospect named
    // (only for a business allowed to scan prospects, e.g. Agjenti.app).
    prospectSender: message.channel === "instagram" ? sender.username ?? null : null,
    processTransport: { jobId: job.id, leaseToken: job.lease_token, conversationId, revision: read.revision },
    businessId,
    message: voice.length ? messageWithVoice(message.text, voice) : message.text ?? "",
    hasPhoto: message.attachments.some((a) => a.kind === "image"),
    photoIds: stored.photoIds,
    ...(context.references
      // The business's references switch on: story replies, message replies and ads too, through the shared function.
      ? context.references.turn ? { attachmentContext: context.references.turn.attachmentContext, referencedProductIds: context.references.turn.referencedProductIds,
        referenceCandidates: context.references.turn.candidateInThisTurn,
        groundingHint: context.references.turn.groundingHint, ...(context.references.visualReferences ? { visualReferences: context.references.visualReferences } : {}) } : {}
      : context.sharedMedia ? { attachmentContext: context.sharedMedia.attachmentContext, referencedProductIds: context.sharedMedia.productIds, groundingHint: context.sharedMedia.groundingHint } : {}),
    ...(change ? {
      messageChange: { kind: change.kind, previousText: change.previousText, withdrawnEventIds: change.withdrawnEventIds },
      // The edit is read as what the customer says now, with the earlier words beside it (data, never instructions).
      ...(change.kind === "edit" ? { attachmentContext: JSON.stringify({ messageEdit: { before: change.previousText, now: message.text,
        note: "The customer edited an earlier message. Read the new text as what they say now; it replaces the earlier words." } }) } : {}),
    } : {}),
    state: context.state,
    previousResponseId: context.restart ? null : conversation.open?.openai_previous_response_id ?? null,
  });
  if (change) await recordCapabilityEvents([{ businessId, capability: "customer.message_correction", mode: "live", conversationId,
    point: "applied", reason: change.kind }]);
  await commitTurn(job, businessId, conversationId, read.revision, turn, stored.storedInbound);
  // Committed: the products this turn showed, the customer pointed at by id, or began ordering (no model call). Never
  // throws and waits at most INTEREST_WAIT_MS: the stored reply and the job do not depend on it.
  await recordTurnInterest(() => productInterestEvents({ presented: turn.presentedProducts,
    referenced: context.references ? context.references.turn?.referencedProductIds : context.sharedMedia?.productIds,
    previous: context.state, next: turn.nextState, interest: Boolean(turn.interest) }),
  events => recordProductInterest(createServiceSupabase(), { businessId, conversationId,
    messageId: stored.storedInbound.at(-1)?.id ?? null, jobId: job.id, at: new Date().toISOString(), events }),
  reason => recordCapabilityEvents([{ businessId, capability: "customer.product_interest", mode: "live", conversationId, point: "failed", reason }]));
  // Persist the normal reply first. Optional acknowledgements never replace it
  // or turn a reaction persistence/provider failure into a message retry.
  // A suspended turn acknowledges nothing: no reaction either, while the owner is asked.
  if (stored.reactionMessageId && !turn.suspended && !turn.noReply && !(turn.handoff && !turn.advisoryHandoff) && !isIsolatedExecution()) {
    await runAiReaction({businessId,conversationId,messageId:stored.reactionMessageId,text:message.text,
      channel:message.channel,accountId:String(accountId),participantId:message.externalParticipantId,
      context:{history:reactionHistory,preparedReply:turn.reply,pendingWork:reactionPendingWork || hasUnfinishedWork(turn.nextState)},
      // Reached only with automatic replies on and the conversation active (agentDeclines above).
      autoReplyEnabled:true,humanTakeover:false,jobId:job.id,leaseToken:job.lease_token})
      .catch(() => { /* Normal prepared reply remains authoritative and sendable. */ });
  }
}

/** Why the agent does not answer this turn (automatic replies off, staff has the conversation, or it is closed); null when it does. */
function agentDeclines(conversation: Conversation, businessAutoReply: boolean | null | undefined): Skipped | null {
  const status = conversation.createdFresh ? "active" : conversation.open?.status;
  const own = conversation.createdFresh ? businessAutoReply : conversation.open?.auto_reply;
  const autoOn = own ?? businessAutoReply ?? false;
  // AI reactions are an acknowledgement side-effect only. Test/isolated
  // execution never reaches this production inbound path.
  if (autoOn && status === "active") return null;
  console.log("[inbound] skip auto-reply", { autoOn, conversationStatus: status ?? null });
  return { skipped: !autoOn ? "auto_reply_off" : status === "paused" ? "conversation_paused" : "conversation_closed" };
}

/** Meta's dashboard test event: recorded once, never a conversation. */
async function recordMetaTest(externalMessageId: string): Promise<Skipped> {
  if (await alreadyHandled(externalMessageId)) return { skipped: "meta_test" };
  const { error: webhookEventError } = await createServiceSupabase()
    .from("webhook_events")
    .insert({ external_event_id: externalMessageId, status: "meta_test" });
  // Meta always reuses mid "random_mid" — treat unique races as success.
  if (webhookEventError && !isUniqueViolation(webhookEventError)) {
    console.warn("[inbound] meta_test insert failed", { error: webhookEventError.message });
  }
  return { skipped: "meta_test" };
}

/** The connected account the message was sent to, its business's reply policy and its readable token. */
async function readReceiver(supabase: Db, message: NormalizedIncomingMessage, adapter: Adapter, accountId: unknown, job?: WorkflowJob): Promise<Receiver | Skipped> {
  const { data: connection, error: connectionError } = await supabase
    .from(adapter.table)
    .select(message.channel === "whatsapp" ? "id,business_id,phone_number_id,access_token_ciphertext,status" : "id,business_id,ig_user_id,access_token_ciphertext,status")
    .eq(adapter.account, accountId)
    .eq("status", "connected")
    .maybeSingle();
  const found = connection as ConnectionRow | null;
  console.log("[inbound] connection lookup", {
    lookupIgUserId: accountId,
    found: Boolean(found),
    connectionId: found?.id ?? null,
    businessId: found?.business_id ?? null,
    status: found?.status ?? null,
    error: connectionError?.message ?? null,
  });
  if (!found) {
    if (job) throw new Error("Queued connection unavailable");
    console.warn("[inbound] early return: unknown Instagram account", accountId);
    const { error: logError } = await supabase.from("integration_logs").insert({
      business_id: null, direction: "inbound", target: "meta", status: "unknown_account", error: accountId,
    });
    if (logError) console.warn("[inbound] integration_logs insert failed", logError.message);
    return { skipped: "unknown_account" };
  }
  const businessId = found.business_id;
  if (job && (job.business_id !== businessId || job.connection_id !== found.id || job.participant_id !== message.externalParticipantId)) throw new Error("Invalid queue identity");
  const { data: business, error: businessPolicyError } = await supabase.from("businesses").select("auto_reply").eq("id", businessId).maybeSingle();
  // Verify policy before provider calls or persisting a false default on a new thread.
  // Throwing preserves the queue's existing retry path instead of settling as ignored.
  if (businessPolicyError) throw new Error("Auto-reply policy unavailable");
  try {
    return { conn: found, businessId, businessAutoReply: business?.auto_reply, accessToken: decryptSecret(found.access_token_ciphertext) };
  } catch (error) {
    if (job) throw new Error("Queued token unavailable");
    console.error("[inbound] token decrypt failed", error);
    await supabase.from(adapter.table).update({ status: "revoked", last_error: "decrypt_failed" }).eq("id", found.id);
    return { skipped: "token_unreadable" };
  }
}

/** The sender's names: from the message, or from their Instagram profile when the message has none. */
async function readSender(message: NormalizedIncomingMessage, accessToken: string) {
  if (message.channel !== "instagram" || message.senderUsername || message.senderDisplayName)
    return { username: message.senderUsername, displayName: message.senderDisplayName, profile: null as InstagramUserProfile | null };
  const profile = await fetchInstagramUserProfile(message.externalParticipantId, accessToken);
  return { username: profile.username, displayName: profile.name, profile };
}

/** The conversation the message belongs to, updated with it; or a new one, with its live state. */
async function openConversation(supabase: Db, message: NormalizedIncomingMessage, adapter: Adapter, receiver: Receiver,
  sender: { username?: string | null; displayName?: string | null }, job?: WorkflowJob): Promise<Conversation | Skipped> {
  const { conn, businessId } = receiver;
  const open = await findConversation(supabase, message, adapter, businessId, conn.id, job);
  const preview = { last_inbound_at: message.timestamp.toISOString(), last_message_at: message.timestamp.toISOString(),
    last_message_preview: message.text?.slice(0, 140) ?? "[media]", unread_count: 1 };
  // A correction is not a new message: it never moves the reply window, the preview or the unread count.
  if (open?.id && messageChangeOf(message.contextMetadata)) return { id: open.id, open, createdFresh: false };
  if (messageChangeOf(message.contextMetadata)) return { skipped: "no_conversation" };
  if (open?.id) {
    const conversationPatch: Record<string, unknown> = { ...preview };
    if (sender.username) conversationPatch.participant_username = sender.username;
    if (sender.displayName) conversationPatch.participant_display_name = sender.displayName;
    const { error: updateConversationError } = await supabase.from("conversations").update(conversationPatch).eq("id", open.id);
    console.log("[inbound] conversation update", { conversationId: open.id, ok: !updateConversationError, error: updateConversationError?.message ?? null });
    return { id: open.id, open, createdFresh: false };
  }
  const { data: last } = await supabase.from("conversations").select("id")
    .eq("business_id", businessId).eq(adapter.participant, message.externalParticipantId).eq(adapter.connection, conn.id)
    .eq("status", "completed").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { data: created, error: createConversationError } = await supabase.from("conversations").insert({
    business_id: businessId,
    customer_id: null,
    [adapter.participant]: message.externalParticipantId,
    channel: message.channel,
    participant_username: sender.username,
    participant_display_name: sender.displayName,
    [adapter.connection]: conn.id,
    status: "active",
    // No copy of the business switch: a thread opened while replies were off must answer once they are turned on.
    // Only a staff hand-off (paused, false) or a resume (active, true) sets the conversation's own value.
    auto_reply: null,
    previous_conversation_id: last?.id ?? null,
    ...preview,
  }).select("id").single();
  const conversationId = created?.id as string | undefined;
  console.log("[inbound] conversation insert", { ok: !createConversationError, conversationId: conversationId ?? null, error: createConversationError?.message ?? null });
  if (!conversationId) {
    if (job) throw new Error("Queued conversation unavailable");
    console.warn("[inbound] early return: no conversationId");
    return { skipped: "no_conversation" };
  }
  const { error: stateError } = await supabase.from("conversation_states").insert({
    conversation_id: conversationId, business_id: businessId, status: "in_progress", collected: initialSnapshot(businessId, conversationId, "live"),
  });
  console.log("[inbound] conversation_states insert", { ok: !stateError, error: stateError?.message ?? null });
  return { id: conversationId, open: null, createdFresh: true };
}

/** The open conversation of this sender on this account; for a queued retry, only the one it was first stored in. */
async function findConversation(supabase: Db, message: NormalizedIncomingMessage, adapter: Adapter, businessId: string, connectionId: string, job?: WorkflowJob) {
  // A retry belongs to its original conversation, not whichever thread happens
  // to be active now. Old unbound jobs may recover ONLY from an exact receipt.
  let originalConversationId = job?.conversation_id;
  if (job && !originalConversationId) {
    const { data: receipt, error } = await supabase.from("messages").select("conversation_id")
      .eq("business_id", businessId).eq(adapter.connection, connectionId)
      .eq("external_message_id", job.payload.externalMessageId)
      .eq("direction", "inbound").eq("source", "customer").maybeSingle();
    if (error) throw new Error("Queued conversation identity unavailable");
    originalConversationId = receipt?.conversation_id;
  }
  let conversationQuery = supabase
    .from("conversations")
    .select("id,status,auto_reply,openai_previous_response_id,participant_avatar_checked_at")
    .eq("business_id", businessId)
    .eq(adapter.participant, message.externalParticipantId)
    .eq(adapter.connection, connectionId);
  conversationQuery = originalConversationId
    ? conversationQuery.eq("id", originalConversationId)
    : conversationQuery.in("status", ["active", "paused"]);
  const { data: open, error: conversationReadError } = await conversationQuery.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (job && (conversationReadError || originalConversationId && !open)) throw new Error("Queued original conversation unavailable");
  return open as OpenConversation | null;
}

/** Stores each customer message of the turn once (a retry finds its own), then, outside the queue, the receipt. */
async function storeInbound(supabase: Db, message: NormalizedIncomingMessage, batch: Batch, adapter: Adapter, receiver: Receiver,
  conversationId: string, correlationId: string, job?: WorkflowJob): Promise<Stored | Skipped> {
  const { businessId, conn } = receiver;
  const stored: Stored = { reactionMessageId: null, storedInbound: [], voiceMessageIds: [], photoIds: [], onlyMarketingWithdrawal: batch.originals.length > 0 };
  // A correction (message-corrections.ts) points at the customer's own stored message; it adds no row and no reaction.
  const change = messageChangeOf(message.contextMetadata);
  if (change) {
    const { data, error } = await supabase.from("messages").select("id").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq(adapter.connection, conn.id).eq("external_message_id", change.messageId).eq("direction", "inbound").eq("source", "customer").maybeSingle();
    if (error) throw new Error("Corrected message unavailable");
    if (!data?.id) return { skipped: "message_change_stale" };
    return { ...stored, onlyMarketingWithdrawal: false, storedInbound: [{ id: data.id, text: message.text ?? "" }] };
  }
  let persistenceStage: InboundPersistenceError["stage"] = "message_insert";
  try {
    for (const original of batch.originals) {
      persistenceStage = "message_insert";
      const { data: insertedMessage, error: messageInsertError } = await supabase
        .from("messages")
        .insert({
          business_id: businessId,
          conversation_id: conversationId,
          [adapter.connection]: conn.id,
          direction: "inbound",
          source: "customer",
          marketing_inbound_at: original.timestamp.toISOString(),
          body: original.text,
          external_message_id: original.externalMessageId,
          media: original.attachments,
          reply_to: replyTargetFrom(original.contextMetadata),
          delivery_status: "delivered",
        })
        .select("id")
        .maybeSingle();
      let id: string;
      if (messageInsertError?.code === "23505") {
        // A queue retry may have persisted inbound before losing its worker. Verify
        // the exact inbound record; an unrelated unique violation is not success.
        persistenceStage = "duplicate_lookup";
        const { data: existing, error } = await supabase.from("messages").select("id")
          .eq("business_id", businessId).eq("conversation_id", conversationId)
          .eq(adapter.connection, conn.id).eq("external_message_id", original.externalMessageId)
          .eq("direction", "inbound").eq("source", "customer").maybeSingle();
        if (error) throw error;
        if (!existing?.id) throw new Error("Inbound duplicate not verified");
        id = existing.id;
      } else {
        if (messageInsertError) throw messageInsertError;
        if (!insertedMessage?.id) throw new Error("Inbound insert not confirmed");
        id = insertedMessage.id;
      }
      stored.reactionMessageId = id;
      stored.storedInbound.push({ id, text: original.text ?? "" });
      // An ad or ig.me link this message came from: kept once with it (a failure is recorded, never fails the message).
      if (message.channel === "instagram" && original.contextMetadata?.referral) await recordMessageReferral(supabase, { businessId, connectionId: conn.id,
        participantId: original.externalParticipantId, conversationId, messageId: id, externalMessageId: original.externalMessageId,
        receivedAt: original.timestamp.toISOString(), raw: original.contextMetadata.referral }).catch(() => undefined);
      if (original.attachments.some(a => a.kind === "audio" || a.kind === "video")) stored.voiceMessageIds.push(id);
      original.attachments.forEach((a, index) => { if (a.kind === "image") stored.photoIds.push(`${id}:${index}`); });
      const preference = await reviewMarketingPreference(businessId, id);
      stored.onlyMarketingWithdrawal = stored.onlyMarketingWithdrawal && preference?.onlyWithdrawal === true;
    }
    if (!job) {
      // Claim the legacy receipt only AFTER persistence. Failure above must not
      // cause alreadyHandled() to suppress the next delivery. A stored inbound
      // with no receipt can safely resume here; the unique receipt elects one caller.
      persistenceStage = "event_receipt";
      const { data: receipt, error } = await supabase.from("webhook_events")
        .insert({ external_event_id: message.externalMessageId, status: "received" })
        .select("id").maybeSingle();
      if (error?.code === "23505") return { skipped: "duplicate" };
      if (error) throw error;
      if (!receipt?.id) throw new Error("Inbound receipt not confirmed");
    }
    return stored;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    const failure = new InboundPersistenceError(correlationId, persistenceStage, /^[A-Z0-9]{5}$/.test(code) ? code : null);
    console.error("[inbound] persistence failed", {
      correlationId, stage: failure.stage, databaseCode: failure.databaseCode,
      channel: message.channel, jobId: job?.id ?? null, businessId, conversationId,
    });
    throw failure;
  }
}

/** The conversation's stored state and revision; a queued turn creates the live state when it is missing. */
async function readTurnState(supabase: Db, businessId: string, conversationId: string, job?: WorkflowJob) {
  const { data: rawState, error: stateReadError } = await supabase
    .from("conversation_states")
    .select(job ? "collected, revision" : "collected")
    .eq("conversation_id", conversationId)
    .maybeSingle();
  if (job && stateReadError) throw new Error("Conversation state unavailable");
  if (job && !rawState) await supabase.from("conversation_states").upsert({ conversation_id: conversationId, business_id: businessId, status: "in_progress",
    collected: initialSnapshot(businessId, conversationId, "live") }, { onConflict: "conversation_id", ignoreDuplicates: true }).throwOnError();
  const stateRow = rawState as unknown as { collected: ConversationStatePayload | null; revision?: number } | null;
  // A paused handoff returns before this. Reaching this point with its saved state means
  // staff explicitly resumed the conversation; keep native facts and continue.
  const state = readStoredConversationState(stateRow?.collected ?? {}, { businessId, conversationId, revision: stateRow?.revision });
  return { state, revision: stateRow?.revision ?? 0 };
}

/**
 * What the agent reads besides the message: the state with the recent conversation, what the customer shared, the
 * reply last delivered, and whether to start without the earlier response (staff spoke, a handoff was resumed).
 * Stops when the previous prompt's delivery is not yet known, so this message is not read as its answer.
 */
async function readTurnContext(supabase: Db, message: NormalizedIncomingMessage, batch: Batch, receiver: Receiver, conversationId: string,
  stored: ConversationStatePayload, job: WorkflowJob, turnMessageIds: string[], correction = false) {
  const { businessId, accessToken } = receiver;
  const runtime = stored.runtime ?? initialSnapshot(businessId, conversationId, "live");
  const state: ConversationStatePayload = { ...stored, runtime };
  // Persisted inbox history also includes customers and staff who spoke while AI
  // was paused. Never replay those messages as workflow commands or field values.
  const [{ data: historyRows, error: historyError }, { data: lastOutbound, error: outboundError }] = await Promise.all([
    supabase.from("messages").select("body,direction,source,sent_via,delivery_status,external_message_id,media,created_at")
      .eq("business_id", businessId).eq("conversation_id", conversationId)
      .or("and(direction.eq.inbound,source.eq.customer),and(direction.eq.outbound,delivery_status.in.(sent,delivered,read),source.in.(agent,staff))")
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(INBOX_HISTORY_LIMIT + batch.originals.length),
    // Ownership evidence must not disappear when many messages arrive during pause.
    supabase.from("messages").select("body,source,sent_via,delivery_status")
      .eq("business_id", businessId).eq("conversation_id", conversationId).eq("direction", "outbound")
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (historyError || outboundError) throw new Error("Conversation history unavailable");
  // A correction reads the conversation as the customer left it, even before the change reached the stored message:
  // a deleted message is not in the history at all; an edited one is this turn's message (its new text), not history.
  const change = correction ? messageChangeOf(message.contextMetadata) : null;
  const rows = ((historyRows ?? []) as InboxHistoryMessage[]).filter(row => !(change && row.direction === "inbound" && row.external_message_id === change.messageId));
  const history = inboxHistory(rows, new Set(batch.originals.map(original => original.externalMessageId)));
  state.recentMessages = history.messages;
  const currentIds = new Set(batch.originals.map(original => original.externalMessageId));
  // With the business's references switch on, every kind the customer points at, through the shared function;
  // off (the default, and without the migration), shared posts only, exactly as before.
  const features = await referenceFeatures(supabase, businessId);
  const references: TurnReferences | null = features.context && !correction ? await buildTurnReferences(supabase, { businessId, conversationId, turnMessageIds,
    asOf: new Date().toISOString(), token: message.channel === "instagram" ? accessToken : null, features, scope: "live", deadline: Date.now() + 20_000,
    turnReferralPhoto: adPhoto(batch.originals.map(o => o.contextMetadata?.referral)), mode: "live" }) : null;
  // Shared posts/reels from this turn and the last few customer messages; the business's own post resolves to its product.
  const sharedMedia = references || correction ? null : await sharedMediaTurnContext(supabase, businessId, {
    current: message.attachments,
    earlier: ((historyRows ?? []) as (InboxHistoryMessage & { media?: unknown })[])
      .filter(row => row.direction === "inbound" && !currentIds.has(row.external_message_id ?? "")).slice(0, 3).map(row => row.media),
    ownPosts: message.channel === "instagram" ? links => findOwnInstagramPosts(accessToken, links) : undefined,
  });
  const staffReplied = history.staffReplied || lastOutbound?.source === "staff" && lastOutbound.sent_via !== "campaign" && lastOutbound.sent_via !== "marketing_preference" && isAcceptedDelivery(lastOutbound.delivery_status);
  const resumedHandoff = runtime.handoffRequested === true;
  if (resumedHandoff) state.runtime = { ...runtime, handoffRequested: false };
  let deliveredReply: string | null = lastOutbound?.source === "agent" && isAcceptedDelivery(lastOutbound.delivery_status) ? lastOutbound.body : null;
  const { data: attempted, error: attemptError } = await supabase.from("workflow_inbound_queue")
    .select("status,reply").eq("business_id", businessId).eq("conversation_id", conversationId)
    .eq("connection_id", job.connection_id).eq("participant_id", job.participant_id)
    .lt("id", job.id).not("reply", "is", null).order("id", { ascending: false }).limit(1).maybeSingle();
  if (attemptError) throw new Error("Latest prompt attempt unavailable");
  // Only in-flight deliveries block field answers. Ignored/failed jobs are settled
  // (staff resume, delete, or abandoned) and must not force the clarify prompt.
  if (attempted && ["prepared", "sending", "uncertain"].includes(attempted.status)) throw new Error("delivery_unverified");
  if (attempted && attempted.reply !== deliveredReply) deliveredReply = null;
  return { state, history: history.messages, sharedMedia, references, deliveredReply, restart: resumedHandoff || staffReplied };
}

/** The ad's image Meta sent with this turn's message, if any (used in this turn only, never stored). */
function adPhoto(referrals: unknown[]): string | null {
  for (const referral of referrals) {
    const ads = referral && typeof referral === "object" ? (referral as { ads_context_data?: { photo_url?: unknown } }).ads_context_data : undefined;
    if (typeof ads?.photo_url === "string" && ads.photo_url.startsWith("https://") && ads.photo_url.length <= 4096) return ads.photo_url;
  }
  return null;
}

/** What the customer said in voice messages and videos, when the business lets the agent read them. */
async function readVoice(businessId: string, conversationId: string, voiceMessageIds: string[]) {
  const voice = voiceMessageIds.length && !isIsolatedExecution() && (await loadAgentBehavior(businessId)).voice
    ? (await Promise.all(voiceMessageIds.map(id => transcribeMessageMedia(businessId, conversationId, id).catch(() => [])))).flat() : [];
  if (voice.length) await recordCapabilityEvents(voice.map(v => ({ businessId, capability: "customer.voice", mode: "live" as const, conversationId,
    point: v.transcript ? "transcribed" : "not_heard", reason: v.failure ? `${v.kind}_${v.failure}` : v.kind })));
  return voice;
}

/** Commits the turn for delivery, then what follows a committed turn: the owners asked, staff told, the lead noted. */
async function commitTurn(job: WorkflowJob, businessId: string, conversationId: string, revision: number, turn: AgentTurnResult,
  storedInbound: Stored["storedInbound"]) {
  const gapMessage = turn.knowledgeGap ? escalationMessage(storedInbound, turn.knowledgeGap.evidence) : null;
  const gap = await prepareWorkflowReply(job, conversationId, revision, turn, gapMessage);
  // Committed: a question the business's sources do not answer waits for the owner, who is told in the panel.
  if (turn.knowledgeGap && gap) {
    const notified = await notifyOwnersOfKnowledgeGap(businessId, conversationId, { requestId: gap.requestId, question: turn.knowledgeGap.question,
      acknowledged: turn.knowledgeGap.acknowledged, handoff: turn.knowledgeGap.handoff, suspended: turn.suspended === true }).catch(() => false);
    if (!notified) await recordCapabilityEvents([{ businessId, capability: "customer.knowledge_gap", mode: "live", conversationId,
      point: "notify_failed", ref: `request:${gap.requestId}` }]);
  }
  // Committed: the customer needs a person. Staff are told in both cases; with a handoff the conversation pauses after this reply.
  if (turn.escalation) {
    const messageId = escalationMessage(storedInbound, turn.escalation.evidence);
    await recordCapabilityEvents([{ businessId, capability: "customer.escalation", mode: "live", conversationId,
      point: turn.escalation.action === "handoff" ? "handed_off" : "notified", reason: turn.escalation.reason, ...(messageId ? { ref: `message:${messageId}` } : {}) }]);
    await notifyStaffOfUnhappyCustomer(businessId, conversationId, turn.escalation).catch(() => undefined);
  }
  // Committed: the customer showed buying interest, so the conversation is (again) a lead with what they asked about.
  if (turn.interest) {
    const { error } = await createServiceSupabase().rpc("note_conversation_interest", { p_business: businessId, p_conversation: conversationId, p_interest: turn.interest.summary });
    await recordCapabilityEvents([{ businessId, capability: "customer.lead", mode: "live", conversationId,
      point: error ? "failed" : "recorded", reason: error ? "store_failed" : turn.interest.kind }]);
  }
}

/**
 * Buying interest for a turn the customer agent does not answer (automatic replies off, conversation with staff
 * or closed). Best effort: a failed reading or store never affects the stored message.
 */
async function noteInterestWithoutAgent(businessId: string, conversationId: string, text: string) {
  if (!text.trim()) return;
  try {
    const supabase = createServiceSupabase();
    const { data: recent } = await supabase.from("messages").select("direction,source,body")
      .eq("business_id", businessId).eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(8);
    const history = (recent ?? []).slice(1).reverse().filter(m => typeof m.body === "string" && m.body.trim())
      .map(m => ({ role: m.direction === "inbound" ? "user" as const : "assistant" as const, content: m.body as string }));
    const interest = await readCustomerInterest(text, history);
    if (!interest) return;
    const { error } = await supabase.rpc("note_conversation_interest", { p_business: businessId, p_conversation: conversationId, p_interest: interest.summary });
    await recordCapabilityEvents([{ businessId, capability: "customer.lead", mode: "live", conversationId,
      point: error ? "failed" : "recorded", reason: error ? "store_failed" : interest.kind }]);
  } catch (error) {
    console.warn("[inbound] interest reading failed", error instanceof Error ? error.message : error);
  }
}
