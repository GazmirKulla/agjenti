import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: vi.fn(async () => undefined) }));
import { loadSharedPosts } from "./shared-posts";

const share = (mediaId: string, sourceUrl = "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1") =>
  ({ kind: "share", caption: "Puzzle", sourceUrl, externalMediaId: mediaId, metadata: { instagramAttachmentType: "ig_post" } });

describe("shared posts in the inbox", () => {
  it("reads the business's own post once, by attachment, and keeps it for later pages", async () => {
    const read = vi.fn(async (_token: string, id: string) => id === "11111"
      ? { media: { productType: "FEED" as const, mediaType: "IMAGE", caption: null, imageUrl: "https://cdn.example/p.jpg", permalink: "https://www.instagram.com/p/ABCDE/" } }
      : { failed: "not_readable" as const });
    const token = vi.fn(async () => "token");
    const messages = [{ id: "m1", media: [share("11111")] }, { id: "m2", media: [{ kind: "image", sourceUrl: "https://x/y.jpg" }, share("22222")] }];
    const posts = await loadSharedPosts("b1", "c1", messages, { read, token, now: () => 0 });
    expect(posts.get("m1")).toEqual({ 0: { permalink: "https://www.instagram.com/p/ABCDE/", imageUrl: "https://cdn.example/p.jpg" } });
    // Another account's post cannot be read: the channel's own card stays.
    expect(posts.has("m2")).toBe(false);
    await loadSharedPosts("b1", "c1", messages, { read, token, now: () => 1000 });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("a story reply shows the business's post the story was (its link expires with the story)", async () => {
    const read = vi.fn(async () => ({ media: { productType: "FEED" as const, mediaType: "IMAGE", caption: null, imageUrl: "https://cdn.example/s.jpg", permalink: "https://www.instagram.com/p/STORY1/" } }));
    const posts = await loadSharedPosts("b3", "c1", [{ id: "m1", reply_to: { story: { id: "55555", url: "https://lookaside.fbsbx.com/x" } } }, { id: "m2", reply_to: { mid: "m-1" } }],
      { read, token: async () => "token", now: () => 0 });
    expect(posts.get("m1")).toEqual({ story: { permalink: "https://www.instagram.com/p/STORY1/", imageUrl: "https://cdn.example/s.jpg" } });
    expect(posts.has("m2")).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads nothing for a post that already has its instagram.com link, or without the business's token", async () => {
    const read = vi.fn();
    const linked = [{ id: "m1", media: [share("33333", "https://www.instagram.com/reel/DdcRykPM0UX/")] }];
    expect((await loadSharedPosts("b2", "c1", linked, { read, token: async () => "token" })).size).toBe(0);
    expect((await loadSharedPosts("b2", "c1", [{ id: "m2", media: [share("44444")] }], { read, token: async () => null })).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });
});
