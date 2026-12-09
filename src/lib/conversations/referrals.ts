import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem } from "@/lib/tracking/system-events";
import { referralFields, type ReferralFields, type StandaloneReferral } from "@/lib/instagram/referral";
export { referralFields, type ReferralFields, type StandaloneReferral };

/**
 * Meta's referral (an ad, an ig.me link) as it arrived, kept once in conversation_referrals
 * (supabase/migrations/20261216120000_instagram_references.sql). Only identifiers and the ad title: never the media
 * URLs, which expire. A referral that came with a customer message is written with that message (storeInbound); one
 * that came alone is written by the webhook (persistStandaloneReferrals), so it is kept even when no message follows.
 * Which referral is the conversation's first touch is derived later (conversation-origin.ts), never copied.
 */
/** The key that makes a repeated delivery of the same standalone event a no-op. */
export function standaloneKey(referral: StandaloneReferral) {
  return `standalone:${referral.participantId}:${new Date(referral.receivedAt).getTime()}:${referral.fields.adId ?? referral.fields.ref ?? ""}`.slice(0, 300);
}

const columns = (fields: ReferralFields) => ({ source: fields.source, type: fields.type, ref: fields.ref, ad_id: fields.adId, ad_title: fields.adTitle, post_id: fields.postId });

/** The table is not there yet (migration not applied): behave as before the migration. */
export function notMigrated(error: { code?: string } | null | undefined) {
  return error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "42703";
}

const CAPABILITY = "system.instagram_referral";

/**
 * Called with the customer message it came with, after that message is stored. A failure never fails the message:
 * the referral is still in the queue payload, from which the backfill reads it; the failure is recorded.
 */
export async function recordMessageReferral(db: SupabaseClient, input: { businessId: string; connectionId: string; participantId: string;
  conversationId: string; messageId: string; externalMessageId: string; receivedAt: string; raw: unknown }) {
  const fields = referralFields(input.raw);
  if (!fields) return;
  const { error } = await db.from("conversation_referrals").upsert({
    business_id: input.businessId, connection_id: input.connectionId, participant_id: input.participantId, conversation_id: input.conversationId,
    message_id: input.messageId, event_key: input.externalMessageId.slice(0, 300), standalone: false, received_at: input.receivedAt, ...columns(fields),
  }, { onConflict: "connection_id,event_key", ignoreDuplicates: true });
  if (!error) return recordSystem(CAPABILITY, "stored", { businessId: input.businessId, reason: "with_message" }).catch(() => undefined);
  await recordSystem(CAPABILITY, notMigrated(error) ? "not_stored" : "failed", { businessId: input.businessId, reason: notMigrated(error) ? "not_migrated" : `with_message:${error.code ?? "db"}` })
    .catch(() => undefined);
}

/**
 * Called by the webhook after the signature check. The account resolves the business (an unknown or disconnected
 * account keeps nothing). The conversation open at that moment, if any, is kept with it: then the referral is a later
 * touch of that conversation; with none open, the next conversation of this sender may take it as its first touch.
 * A database failure throws, so the webhook answers with an error and Meta delivers the event again.
 */
export async function persistStandaloneReferrals(referrals: StandaloneReferral[], client?: SupabaseClient) {
  if (!referrals.length) return;
  const db = client ?? createServiceSupabase();
  for (const referral of referrals) {
    const { data: connection, error } = await db.from("instagram_connections").select("id,business_id")
      .eq("ig_user_id", referral.accountId).eq("status", "connected").maybeSingle();
    if (error) throw new Error("Referral connection lookup failed");
    if (!connection) continue;
    const { data: open, error: openError } = await db.from("conversations").select("id")
      .eq("business_id", connection.business_id).eq("instagram_connection_id", connection.id).eq("instagram_participant_id", referral.participantId)
      .in("status", ["active", "paused"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (openError) throw new Error("Referral conversation lookup failed");
    const { error: writeError } = await db.from("conversation_referrals").upsert({
      business_id: connection.business_id, connection_id: connection.id, participant_id: referral.participantId, conversation_id: open?.id ?? null,
      message_id: null, event_key: standaloneKey(referral), standalone: true, received_at: referral.receivedAt, ...columns(referral.fields),
    }, { onConflict: "connection_id,event_key", ignoreDuplicates: true });
    if (writeError && notMigrated(writeError)) {
      await recordSystem(CAPABILITY, "not_stored", { businessId: connection.business_id, reason: "not_migrated" }).catch(() => undefined);
      continue;
    }
    if (writeError) {
      // The database's scope check (P0001 referral_scope_mismatch, 23503) refuses the same row every time: recorded, not retried.
      const refused = writeError.code === "P0001" || writeError.code === "23503";
      await recordSystem(CAPABILITY, "failed", { businessId: connection.business_id, reason: `standalone:${refused ? "scope" : writeError.code ?? "db"}` }).catch(() => undefined);
      if (refused) continue;
      throw new Error("Referral persistence failed");
    }
    await recordSystem(CAPABILITY, "stored", { businessId: connection.business_id, reason: open ? "standalone_open_thread" : "standalone_no_thread" }).catch(() => undefined);
  }
}
