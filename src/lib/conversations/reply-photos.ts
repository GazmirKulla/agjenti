import { createServiceSupabase } from "@/lib/supabase/service";
import { defaultCommunicationPolicy, parseCommunicationPolicy } from "@/lib/agents/communication-policy";
import { splitInstagramText } from "@/lib/instagram/split-text";
import type { SendInstagramResult } from "@/lib/instagram/send";
import type { PartObserver } from "./delivery-status";
import { channelAdapter, type MessagingChannel } from "./channel";
import { productPhotos } from "@/lib/products/photos";

/** At most this many product photos follow one reply. */
export const MAX_REPLY_PHOTOS = 5;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sendableUrl = (value: unknown): value is string => typeof value === "string" && /^https:\/\/\S+$/.test(value.trim()) && value.trim().length <= 2000;

export type ReplyProductPhoto = { productId: string; url: string };

/**
 * The photos that follow a reply, in order: when the customer asked for more photos of one product (galleryOf),
 * that product's photos first, then the cover of each other product the reply presented through catalog slots.
 * Only active products of this business with a stored https photo, not already sent in this conversation, at most
 * MAX_REPLY_PHOTOS. The business can turn this off in the agent's communication settings. This is a proposal: the
 * queue re-reads every photo from the products table before anything is sent.
 */
export async function replyProductPhotos(input: {
  businessId: string; productIds: readonly string[]; communication?: unknown; conversationId?: string | null; galleryOf?: string | null;
}): Promise<ReplyProductPhoto[]> {
  const policy = input.communication ? parseCommunicationPolicy(input.communication) : defaultCommunicationPolicy;
  const gallery = input.galleryOf && uuid.test(input.galleryOf) ? input.galleryOf : null;
  const ids = [...new Set([...(gallery ? [gallery] : []), ...input.productIds])].filter(id => uuid.test(id));
  if (policy.productPhotos !== "send" || !ids.length) return [];
  const db = createServiceSupabase();
  const read = (columns: string) => db.from("products").select(columns).eq("business_id", input.businessId).in("id", ids).eq("is_active", true).is("archived_at", null);
  const [counted, sent] = await Promise.all([
    read("id,image_url,photos"),
    input.conversationId
      ? db.from("messages").select("media").eq("business_id", input.businessId).eq("conversation_id", input.conversationId)
        .eq("direction", "outbound").not("media", "is", null).order("created_at", { ascending: false }).limit(200)
      : Promise.resolve({ data: [] as { media: unknown }[], error: null }),
  ]);
  // Before the gallery migration the column is absent: the cover alone.
  const products = (counted.error ? await read("id,image_url") : counted) as unknown as { data: { id: string; image_url: string | null; photos?: unknown }[] | null; error: unknown };
  // Photos only add to a reply whose text already names the products and prices; without a confirmed
  // read the reply goes as text.
  if (products.error || sent.error) return [];
  const already = new Set((sent.data ?? []).flatMap(row => Array.isArray(row.media) ? row.media : [])
    .map(item => item && typeof item === "object" ? (item as { sourceUrl?: unknown }).sourceUrl : null)
    .filter((url): url is string => typeof url === "string"));
  const photos: ReplyProductPhoto[] = [];
  const add = (productId: string, url: unknown) => {
    if (photos.length >= MAX_REPLY_PHOTOS || !sendableUrl(url) || already.has(url.trim()) || photos.some(photo => photo.url === url.trim())) return;
    photos.push({ productId, url: url.trim() });
  };
  for (const id of ids) {
    const row = (products.data ?? []).find(item => item.id === id);
    if (!row) continue;
    if (id === gallery) for (const photo of productPhotos(row)) add(id, photo.url);
    else add(id, row.image_url);
  }
  return photos;
}

/**
 * One agent reply as one transport job: the text, then each photo, numbered as parts of the same total.
 * Every part is recorded before the next request and nothing is replayed. A photo the channel rejects is
 * a failed part (the message shows it) and the delivered text stands; an unknown result stops the send as
 * uncertain.
 */
export async function sendReplyWithPhotos(params: {
  channel: MessagingChannel; accountId: string; token: string; to: string; body: string;
  photos: readonly { url: string }[]; onPart?: PartObserver;
}, adapter: Pick<ReturnType<typeof channelAdapter>, "send" | "sendImage"> = channelAdapter(params.channel)): Promise<SendInstagramResult> {
  const body = params.body.trim();
  const textParts = params.channel === "whatsapp" ? 1 : splitInstagramText(body).length;
  const total = textParts + params.photos.length;
  const target = { accountId: params.accountId, token: params.token, to: params.to };
  const at = (offset: number): PartObserver | undefined => params.onPart
    ? (part) => params.onPart!({ ...part, index: part.index + offset }, total) : undefined;
  const text = await adapter.send({ ...target, body, onPart: at(0) });
  if (!text.ok) return text;
  let messageId = text.messageId;
  for (const [index, photo] of params.photos.entries()) {
    const sent = await adapter.sendImage({ ...target, url: photo.url, onPart: at(textParts + index) });
    if (sent.ok) { messageId = sent.messageId ?? messageId; continue; }
    // A rejected photo stays recorded as a failed part; the other photos still go.
    if (sent.parts?.some(part => part.status === "uncertain") ?? true) return sent;
  }
  return { ok: true, messageId };
}
