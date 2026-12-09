import type { SupabaseClient } from "@supabase/supabase-js";
import { notMigrated } from "./referrals";

/**
 * Where a conversation came from (its first touch) and the referrals that reached it later, derived from what is
 * stored once: the conversation's first customer message and conversation_referrals. Nothing is copied.
 *
 * The first touch is, in order:
 *  1. the referral that came with the conversation's first customer message;
 *  2. otherwise a standalone referral of the same sender on the same account that came before that message, after the
 *     sender's previous conversation, while no conversation was open, and at most 7 days before (Meta's window after
 *     an ad): it opened this thread;
 *  3. otherwise what the first message itself pointed at (a story reply, a shared post, a photo) or plain text.
 * A referral that reached the conversation once it was open is a later touch: an existing conversation is never
 * attributed to a later ad.
 */
export type Touch =
  | { kind: "ad" | "link"; at: string; messageId: string | null; standalone: boolean; adId: string | null; adTitle: string | null; ref: string | null }
  | { kind: "story_reply" | "shared_post" | "photo" | "text"; at: string; messageId: string };
export type ConversationOrigin = { first: Touch | null; later: Touch[]; referrals: "read" | "not_migrated" };

type ReferralRow = { id: string; conversation_id: string | null; message_id: string | null; standalone: boolean; source: string | null;
  ad_id: string | null; ad_title: string | null; ref: string | null; received_at: string };
type FirstMessage = { id: string; created_at: string; reply_to: unknown; media: unknown };

const WINDOW_MS = 7 * 86_400_000;
const record = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

function referralTouch(row: ReferralRow): Touch {
  return { kind: row.ad_id || row.source === "ADS" ? "ad" : "link", at: row.received_at, messageId: row.message_id, standalone: row.standalone,
    adId: row.ad_id, adTitle: row.ad_title, ref: row.ref };
}

function messageTouch(message: FirstMessage): Touch {
  const media = Array.isArray(message.media) ? message.media.map(record) : [];
  const kind = record(record(message.reply_to)?.story) ? "story_reply"
    : media.some(m => m?.kind === "share") ? "shared_post" : media.some(m => m?.kind === "image") ? "photo" : "text";
  return { kind, at: message.created_at, messageId: message.id };
}

/** Pure: the origin from the rows (tested without a database). */
export function deriveOrigin(input: { first: FirstMessage | null; previousEndedAt: string | null; ownRows: ReferralRow[]; unboundRows: ReferralRow[];
  referrals: ConversationOrigin["referrals"] }): ConversationOrigin {
  const { first } = input;
  if (!first) return { first: null, later: input.ownRows.map(referralTouch), referrals: input.referrals };
  const firstAt = Date.parse(first.created_at), after = input.previousEndedAt ? Date.parse(input.previousEndedAt) : -Infinity;
  const withFirst = input.ownRows.find(row => row.message_id === first.id && !row.standalone);
  const opener = withFirst ?? [...input.unboundRows]
    .filter(row => row.standalone && !row.conversation_id && Date.parse(row.received_at) <= firstAt && Date.parse(row.received_at) > after
      && firstAt - Date.parse(row.received_at) <= WINDOW_MS)
    .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at))[0];
  const later = input.ownRows.filter(row => row.id !== opener?.id).sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at)).map(referralTouch);
  return { first: opener ? referralTouch(opener) : messageTouch(first), later, referrals: input.referrals };
}

/** Reads within this business and this conversation only. Without the migration, the origin comes from the first message. */
export async function conversationOrigin(db: SupabaseClient, businessId: string, conversationId: string): Promise<ConversationOrigin | null> {
  const conversation = await db.from("conversations").select("id,instagram_connection_id,instagram_participant_id,previous_conversation_id")
    .eq("business_id", businessId).eq("id", conversationId).maybeSingle();
  if (conversation.error) throw new Error("origin_conversation_unavailable");
  if (!conversation.data) return null;
  const c = conversation.data as { instagram_connection_id: string | null; instagram_participant_id: string | null; previous_conversation_id: string | null };
  const [firstRead, previousRead] = await Promise.all([
    db.from("messages").select("id,created_at,reply_to,media").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq("direction", "inbound").eq("source", "customer").order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1).maybeSingle(),
    c.previous_conversation_id
      ? db.from("conversations").select("last_message_at").eq("business_id", businessId).eq("id", c.previous_conversation_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (firstRead.error || previousRead.error) throw new Error("origin_messages_unavailable");
  const columns = "id,conversation_id,message_id,standalone,source,ad_id,ad_title,ref,received_at";
  const own = await db.from("conversation_referrals").select(columns).eq("business_id", businessId).eq("conversation_id", conversationId);
  if (own.error && notMigrated(own.error))
    return deriveOrigin({ first: firstRead.data as FirstMessage | null, previousEndedAt: null, ownRows: [], unboundRows: [], referrals: "not_migrated" });
  if (own.error) throw new Error("origin_referrals_unavailable");
  const unbound = c.instagram_connection_id && c.instagram_participant_id
    ? await db.from("conversation_referrals").select(columns).eq("business_id", businessId).eq("connection_id", c.instagram_connection_id)
      .eq("participant_id", c.instagram_participant_id).is("conversation_id", null).eq("standalone", true)
    : { data: [], error: null };
  if (unbound.error) throw new Error("origin_referrals_unavailable");
  return deriveOrigin({ first: firstRead.data as FirstMessage | null, previousEndedAt: (previousRead.data as { last_message_at?: string } | null)?.last_message_at ?? null,
    ownRows: (own.data ?? []) as ReferralRow[], unboundRows: (unbound.data ?? []) as ReferralRow[], referrals: "read" });
}
