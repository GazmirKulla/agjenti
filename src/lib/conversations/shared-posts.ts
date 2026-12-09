import { readOwnMedia } from "@/lib/instagram/media";
import { sharedMediaFrom } from "@/lib/instagram/shared-media";
import type { NormalizedAttachment } from "@/lib/instagram/types";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem } from "@/lib/tracking/system-events";
import { conversationToken } from "./turn-references";

/**
 * The business's own posts that customers shared or replied to (a story reply) in a thread, as staff see them: the post's photo and its
 * instagram.com link. Instagram's message link for a shared post expires; the post itself is read with the business's
 * own token (only its own posts are readable). Display only, never given to the agent. Read after the caller has
 * authorized the thread; at most PER_PAGE posts per page, each read once per CACHE_MS on this server.
 */
export type SharedPost = { permalink: string | null; imageUrl: string | null };
const PER_PAGE = 6;
const CACHE_MS = 6 * 3600_000, MISS_MS = 30 * 60_000, MAX_CACHED = 500;
const cache = new Map<string, { until: number; post: SharedPost | null }>();
type Read = typeof readOwnMedia;

/** By attachment index ("0", "1"…), and "story" for the story the message replies to. */
export type SharedPosts = Record<string, SharedPost>;
const storyId = (replyTo: unknown) => {
  const story = replyTo && typeof replyTo === "object" ? (replyTo as { story?: { id?: unknown } }).story : null;
  return typeof story?.id === "string" && /^[0-9]{5,40}$/.test(story.id) ? story.id : null;
};

export async function loadSharedPosts(businessId: string, conversationId: string, messages: { id: string; media?: unknown; reply_to?: unknown }[],
  deps: { read?: Read; token?: () => Promise<string | null>; now?: () => number } = {}): Promise<Map<string, SharedPosts>> {
  const now = deps.now ?? Date.now;
  const wanted = messages.flatMap(m => [
    ...(storyId(m.reply_to) ? [{ messageId: m.id, index: "story", mediaId: storyId(m.reply_to)! }] : []),
    ...(Array.isArray(m.media) ? m.media as Partial<NormalizedAttachment>[] : []).flatMap((attachment, index) => {
      const shared = sharedMediaFrom(attachment);
      // A reel or post shared by its instagram.com link already opens there.
      return shared?.mediaId && !shared.permalink ? [{ messageId: m.id, index: String(index), mediaId: shared.mediaId }] : [];
    }),
  ]).slice(0, PER_PAGE);
  const found = new Map<string, SharedPosts>();
  if (!wanted.length) return found;
  const key = (mediaId: string) => `${businessId}:${mediaId}`;
  const missing = [...new Set(wanted.map(w => w.mediaId).filter(id => (cache.get(key(id))?.until ?? 0) <= now()))];
  if (missing.length) {
    const token = await (deps.token ?? (() => conversationToken(createServiceSupabase(), businessId, conversationId)))().catch(() => null);
    if (token) await Promise.all(missing.map(async mediaId => {
      const read = await (deps.read ?? readOwnMedia)(token, mediaId, { timeoutMs: 2000 });
      await recordSystem("system.instagram_media", "media" in read ? "read" : read.failed === "not_readable" ? "not_readable" : "unavailable", { businessId }).catch(() => undefined);
      const post = "media" in read && (read.media.permalink || read.media.imageUrl) ? { permalink: read.media.permalink ?? null, imageUrl: read.media.imageUrl } : null;
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
      cache.set(key(mediaId), { until: now() + (post ? CACHE_MS : MISS_MS), post });
    }));
  }
  for (const w of wanted) {
    const post = cache.get(key(w.mediaId))?.post;
    if (post) found.set(w.messageId, { ...found.get(w.messageId), [w.index]: post });
  }
  return found;
}
