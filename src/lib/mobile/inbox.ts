import { authenticatedReadClient } from "@/lib/auth/read-client";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { instagramReplyWindow } from "@/lib/instagram/window";
import type { NormalizedAttachment } from "@/lib/instagram/types";
import type { CustomerOrder, ThreadConversation, loadThreadMessages } from "@/lib/conversations/inbox-read";
import type { PauseReason } from "@/lib/conversations/pause-reason";
import type { SharedPost } from "@/lib/conversations/shared-posts";

export const mobileInboxHeaders = { "Cache-Control": "private, no-store" };

/**
 * Same identity, membership and module permission as the web Inbox.
 * Reads then use the service client with explicit business filters, like the web page.
 */
export async function mobileInboxAccess(request: Request, slug: string) {
  const identity = await authenticatedReadClient(request);
  if (!identity) return { status: 401 as const };
  const access = await requireBusinessAccess(identity.user.id, slug);
  if (!access) return { status: 403 as const };
  const allowed = await identity.db.rpc("current_user_module_allowed", {
    p_business: access.business.id,
    p_module: "inbox",
  });
  if (allowed.error) return { status: 503 as const };
  if (allowed.data !== true) return { status: 403 as const };
  return { status: 200 as const, businessId: access.business.id, db: createServiceSupabase() };
}

export function mobileInboxError(status: 401 | 403 | 404 | 503) {
  const error = status === 401 ? "Hyr përsëri në llogari." : status === 403 ? "Nuk ke qasje në Inbox." : status === 404 ? "Biseda nuk u gjet." : "Inbox-i nuk u ngarkua.";
  return Response.json({ error }, { status, headers: mobileInboxHeaders });
}

/**
 * `type`: the channel's own item type (story_mention, ig_reel, ig_post…), so the app can say what was shared.
 * Newer servers (Dec 2026): `transcript` what the Agent heard in a voice message or video, `notHeard` when it could not;
 * `post` the business's own post a customer shared (its photo and link, read from Instagram). `url` is null only for a
 * voice message or video whose link expired but whose words were heard.
 */
export type MobileAttachment = { kind: string; url: string | null; filename: string | null; caption: string | null; type: string | null;
  transcript?: string | null; notHeard?: boolean; post?: SharedPost | null };

const https = (value: unknown) => (typeof value === "string" && value.startsWith("https://") && value.length <= 4000 ? value : null);
const post = (value: SharedPost | undefined): SharedPost | null =>
  value && (https(value.imageUrl) || https(value.permalink)) ? { imageUrl: https(value.imageUrl), permalink: https(value.permalink) } : null;

function attachments(media: unknown, posts: Record<string, SharedPost> | null): MobileAttachment[] {
  if (!Array.isArray(media)) return [];
  return media.flatMap((item: Partial<NormalizedAttachment> & { filename?: unknown; caption?: unknown; transcript?: unknown; transcriptFailure?: unknown }, index) => {
    const kind = typeof item?.kind === "string" ? item.kind : "document";
    // Only direct https media; never pass other schemes to the native client.
    const url = https(item?.sourceUrl);
    const voice = kind === "audio" || kind === "video";
    const transcript = voice && typeof item.transcript === "string" ? item.transcript.slice(0, 4000) : null;
    const notHeard = voice && typeof item.transcriptFailure === "string";
    if (!url && !transcript && !notHeard) return [];
    return [{
      kind,
      url,
      filename: typeof item.filename === "string" ? item.filename : null,
      caption: typeof item.caption === "string" ? item.caption : null,
      type: typeof item.metadata?.instagramAttachmentType === "string" ? item.metadata.instagramAttachmentType.slice(0, 40) : null,
      ...(voice ? { transcript, notHeard } : {}),
      post: post(posts?.[String(index)]),
    }];
  });
}

function storyReply(value: unknown, posts: Record<string, SharedPost> | null) {
  const story = value && typeof value === "object" && !Array.isArray(value) ? (value as { story?: { id?: unknown; url?: unknown } }).story : null;
  if (!story || typeof story !== "object") return null;
  // The story's own link expires with it; `post` is the business's post it showed, when Instagram still has it.
  return { story: { id: typeof story.id === "string" ? story.id : null, url: https(story.url), post: post(posts?.story) } };
}
type ThreadMessage = Awaited<ReturnType<typeof loadThreadMessages>>[number];
/** pauseReason: why the Agent does not answer in a paused conversation (a code the app words), null when unknown. */
export function mobileThread(conversation: ThreadConversation, messages: ThreadMessage[], orders: CustomerOrder[] = [], pauseReason: PauseReason | null = null) {
  return {
    conversation: {
      id: conversation.id,
      name: conversation.name,
      handle: conversation.handle,
      avatarUrl: conversation.avatarUrl,
      status: conversation.status,
      channel: conversation.channel,
      replyWindow: conversation.channel === "instagram" ? instagramReplyWindow(conversation.last_inbound_at) : "standard",
      pauseReason: conversation.status === "paused" ? pauseReason : null,
      pinned: conversation.pinned,
    },
    // Only a customer of this business; never foreign PII from the join.
    customer: {
      linked: Boolean(conversation.customer),
      name: conversation.customer?.display_name || conversation.participant_display_name || null,
      phone: conversation.customer?.phone ?? null,
      since: conversation.customer?.created_at ?? null,
    },
    orders: orders.map((order) => ({
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      total: order.total_amount,
      currency: order.currency,
      createdAt: order.created_at,
      items: order.items,
    })),
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction === "outbound" ? "outbound" : "inbound",
      source: m.source,
      // "instagram_app" | "whatsapp_app" when the business wrote from the native app.
      sentVia: m.sent_via ?? null,
      campaignName: m.campaign_name ?? null,
      body: m.body,
      createdAt: m.created_at,
      // The customer unsent / edited this message on the channel; null otherwise.
      deletedAt: m.customer_deleted_at ?? null,
      editedAt: m.customer_edited_at ?? null,
      // Another message in this conversation the customer replied to, or the business's story.
      // `images`: the photos of the message replied to, so a reply to a photo shows which one.
      replyTo: m.reply_quote ? { messageId: m.reply_quote.messageId, body: m.reply_quote.body, deleted: m.reply_quote.deleted,
        images: (m.reply_quote.images ?? []).flatMap((src: string) => https(src) ?? []) }
        : storyReply(m.reply_to, m.shared_posts),
      // The ad or link the conversation came from (Instagram / Messenger referral); never the ad's numbers.
      referral: m.referral ? { source: m.referral.source, adTitle: m.referral.adTitle, ref: m.referral.ref, adId: m.referral.adId ?? null } : null,
      deliveryStatus: m.delivery_status,
      deliveryError: m.delivery_error,
      transportRequestId: m.transport_request_id ?? null,
      attachments: attachments(m.media, m.shared_posts),
    })),
  };
}
