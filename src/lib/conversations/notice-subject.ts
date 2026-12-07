import type { SupabaseClient } from "@supabase/supabase-js";
import { conversationDisplayName } from "./ensure-customer";
import { participantAvatarUrl } from "./participant-avatar";

/** Who a follow-up notice is about, read from the conversation it opens: the row shows them, never parsed title text. */
export type NoticeSubject = { name: string; channel: "instagram" | "whatsapp" | "panel"; avatarUrl: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The panel address of one conversation, as every notice writer links it. */
export function conversationNoticeHref(slug: string, conversationId: string) {
  return `/b/${slug}/inbox/${conversationId}`;
}

/** The conversation a notice opens, when its link is exactly that business's conversation address; otherwise null. */
export function noticeConversationId(slug: string, href: string | null | undefined): string | null {
  const prefix = conversationNoticeHref(slug, "");
  if (!href || href.length <= prefix.length || href.slice(0, prefix.length) !== prefix) return null;
  const id = href.slice(prefix.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}

type Notice = { href: string | null };

/**
 * Adds each notice's customer (name, channel, photo link) from conversations of this business only. A notice with no
 * conversation, or whose conversation is gone or unreadable, keeps `subject: null` and shows as a general notice.
 * Photo links are signed here, so call it only while rendering for someone allowed to see these notices.
 */
export async function withNoticeSubjects<T extends Notice>(db: SupabaseClient, businessId: string, slug: string, notices: T[]): Promise<(T & { subject: NoticeSubject | null })[]> {
  const ids = [...new Set(notices.map(notice => noticeConversationId(slug, notice.href)).filter((id): id is string => !!id))];
  const subjects = new Map<string, NoticeSubject>();
  if (ids.length) {
    const { data } = await db.from("conversations")
      .select("id,channel,participant_display_name,participant_username,participant_avatar_path,participant_avatar_checked_at,customers(business_id,display_name,username)")
      .eq("business_id", businessId).in("id", ids);
    for (const row of data ?? []) {
      const customer = row.customers as unknown as { business_id: string; display_name: string | null; username: string | null } | null;
      subjects.set(row.id, {
        name: conversationDisplayName({ ...row, customers: customer?.business_id === businessId ? customer : null }),
        channel: row.channel === "whatsapp" || row.channel === "panel" ? row.channel : "instagram",
        avatarUrl: participantAvatarUrl(businessId, row.id, row.participant_avatar_path, row.participant_avatar_checked_at),
      });
    }
  }
  return notices.map(notice => ({ ...notice, subject: subjects.get(noticeConversationId(slug, notice.href) ?? "") ?? null }));
}
