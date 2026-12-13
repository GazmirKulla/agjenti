import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import type { Snapshot } from "@/lib/orchestration/contracts";
import type { CustomerMessageChange } from "./provider-message-changes";
import { referenceFeatures } from "./reference-features";
import { notifyStaffOfChangedFact } from "./escalation";

/**
 * A customer edited or deleted an earlier message (docs/research/instagram-coverage-plan.md §5). When the business's
 * corrections switch is on and an open process took facts from that message, the change becomes a turn in the
 * existing queue (one per change: `edit:<mid>:<ms>`, `delete:<mid>`), serialized with the customer's other messages:
 * an edit is read as what the customer says now, a deletion withdraws those facts without a reading. A process that
 * already started an action is never changed here: staff are told, and the existing amendment paths apply.
 * Nothing here is a new message row; the stored message itself is changed by record_customer_message_change.
 */
export type MessageChangeContext = { kind: "edit" | "delete"; messageId: string; previousText: string | null; withdrawnEventIds: string[] };

type Instance = Snapshot["instances"][string];
const open = (i: Instance) => !["completed", "cancelled", "handoff", "failed"].includes(i.status);
const acting = (i: Instance) => Boolean(i.action) || i.status === "waiting_effect";

/** The open instances that hold a fact from these turns: free to correct, or already acting. */
export function affectedInstances(snapshot: Snapshot | null | undefined, eventIds: readonly string[]) {
  const ids = new Set(eventIds);
  const hit = Object.values(snapshot?.instances ?? {}).filter(i => open(i) && Object.values(i.facts).some(f => ids.has(f.eventId)));
  return { free: hit.filter(i => !acting(i)).map(i => i.id), acting: hit.filter(acting).map(i => i.id) };
}

/** The turns in which an open process took a photo of this message (it may have been sent in an earlier turn). */
export const photoEventIds = (snapshot: Pick<Snapshot, "instances"> | null, rowId: string) => Object.values(snapshot?.instances ?? {}).filter(open)
  .flatMap(i => Object.values(i.facts).filter(f => f.media?.some(id => id.startsWith(`${rowId}:`))).map(f => f.eventId));

/** The event ids of the queue jobs that carried this message (alone, or in a batch it led or joined). */
async function messageEventIds(db: SupabaseClient, businessId: string, connectionId: string, messageId: string) {
  const [alone, batched] = await Promise.all([
    db.from("workflow_inbound_queue").select("id").eq("business_id", businessId).eq("connection_id", connectionId).eq("external_id", messageId),
    db.from("workflow_inbound_queue").select("id").eq("business_id", businessId).eq("connection_id", connectionId)
      .contains("batch_payloads", [{ externalMessageId: messageId }]),
  ]);
  if (alone.error || batched.error) throw new Error("message_change_jobs_unavailable");
  return [...new Set([...(alone.data ?? []), ...(batched.data ?? [])].map(row => `job:${row.id}:customer`))];
}

/**
 * Called by the webhook, before the change is applied to the stored message (the earlier text is read here).
 * Never throws for one change's own failure: it is recorded; the change itself is still stored by the caller.
 */
export async function queueMessageCorrections(changes: CustomerMessageChange[], client?: SupabaseClient): Promise<number> {
  if (!changes.some(change => change.channel === "instagram")) return 0;
  // A correction is best effort: without the database the change itself is still stored (and retried) by the caller.
  let db: SupabaseClient;
  try { db = client ?? createServiceSupabase(); } catch { return 0; }
  let count = 0;
  for (const change of changes) {
    if (change.channel !== "instagram") continue;
    const connection = await db.from("instagram_connections").select("id,business_id").eq("ig_user_id", change.accountId).eq("status", "connected").maybeSingle();
    if (connection.error || !connection.data) continue;
    const businessId = connection.data.business_id as string, connectionId = connection.data.id as string;
    const kind = change.deleted ? "delete" as const : "edit" as const;
    const record = (point: string, reason: string, conversationId?: string) => recordCapabilityEvents([{ businessId, capability: "customer.message_correction",
      mode: "live", point, reason, ...(conversationId ? { conversationId } : {}) }]).catch(() => undefined);
    try {
      if (!(await referenceFeatures(db, businessId)).corrections) continue;
      const target = await db.from("messages").select("id,conversation_id,body,customer_deleted_at").eq("business_id", businessId)
        .eq("instagram_connection_id", connectionId).eq("external_message_id", change.messageId).eq("direction", "inbound").eq("source", "customer").maybeSingle();
      if (target.error) throw new Error("message_change_target_unavailable");
      // A change to a message never stored, or one already deleted, has nothing to correct.
      if (!target.data || target.data.customer_deleted_at) { await record("ignored", target.data ? "already_deleted" : "unknown_message"); continue; }
      const conversationId = target.data.conversation_id as string;
      const [conversation, state] = await Promise.all([
        db.from("conversations").select("status,auto_reply,instagram_participant_id").eq("business_id", businessId).eq("id", conversationId).maybeSingle(),
        db.from("conversation_states").select("collected").eq("business_id", businessId).eq("conversation_id", conversationId).maybeSingle(),
      ]);
      if (conversation.error || state.error) throw new Error("message_change_state_unavailable");
      // Only the customer of this conversation (the participant binding), and only while it is open.
      if (!conversation.data || conversation.data.instagram_participant_id !== change.participantId) { await record("ignored", "other_participant", conversationId); continue; }
      const snapshot = (state.data?.collected as Snapshot | null)?.schemaVersion === 4 ? state.data!.collected as Snapshot : null;
      const eventIds = [...new Set([...await messageEventIds(db, businessId, connectionId, change.messageId), ...(change.deleted ? photoEventIds(snapshot, target.data.id as string) : [])])];
      const affected = affectedInstances(snapshot, eventIds);
      if (affected.acting.length) {
        // An action started on what the customer changed: staff decide (reconciliation or amendment), once per change.
        await notifyStaffOfChangedFact(businessId, conversationId, `${kind}:${change.messageId}`, kind);
        await record("staff_notified", `${kind}:action_started`, conversationId);
      }
      if (!affected.free.length) { if (!affected.acting.length) await record("ignored", `${kind}:no_open_fact`, conversationId); continue; }
      if (conversation.data.status !== "active") { await record("ignored", `${kind}:conversation_not_active`, conversationId); continue; }
      const key = kind === "delete" ? `delete:${change.messageId}` : `edit:${change.messageId}:${Date.parse(change.occurredAt)}`;
      const messageChange: MessageChangeContext = { kind, messageId: change.messageId, previousText: (target.data.body as string | null) ?? null, withdrawnEventIds: eventIds };
      const payload = { channel: "instagram", externalMessageId: key, externalParticipantId: change.participantId, text: change.deleted ? null : change.text,
        attachments: [], timestamp: change.occurredAt, contextMetadata: { instagramAccountId: change.accountId, messageChange } };
      const queued = await db.from("workflow_inbound_queue").upsert({ business_id: businessId, channel: "instagram", connection_id: connectionId,
        participant_id: change.participantId, external_id: key, payload }, { onConflict: "connection_id,external_id", ignoreDuplicates: true });
      if (queued.error) throw new Error("message_change_queue_failed");
      count++;
      await record("queued", kind, conversationId);
    } catch (error) {
      await record("failed", error instanceof Error && /^message_change_[a-z_]+$/.test(error.message) ? error.message : "unexpected");
    }
  }
  return count;
}

/** The change carried by a queued job, validated (server-written; a malformed one is treated as none). */
export function messageChangeOf(metadata: Record<string, unknown> | null | undefined): MessageChangeContext | null {
  const value = metadata?.messageChange as Partial<MessageChangeContext> | undefined;
  if (!value || (value.kind !== "edit" && value.kind !== "delete") || typeof value.messageId !== "string" || !value.messageId
    || !Array.isArray(value.withdrawnEventIds) || value.withdrawnEventIds.length > 20 || !value.withdrawnEventIds.every(id => typeof id === "string" && /^job:\d+:customer$/.test(id))
    || !(value.previousText === null || typeof value.previousText === "string")) return null;
  return value as MessageChangeContext;
}
