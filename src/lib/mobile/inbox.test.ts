import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));

import { mobileThread } from "./inbox";

const conversation = { id: "c", channel: "instagram", status: "paused", last_inbound_at: null, customer_id: null, participant_display_name: "Ana",
  participant_username: "ana", customer: null, name: "Ana", handle: "@ana", avatarUrl: null };
const message = (extra: Record<string, unknown>) => ({ id: "m", direction: "inbound", source: "customer", sent_via: null, campaign_id: null, campaign_name: null,
  body: null, media: [], created_at: "2026-12-17T10:00:00Z", customer_deleted_at: null, customer_edited_at: null, reply_to: null, delivery_status: null,
  delivery_error: null, external_message_id: null, transport_request_id: null, message_transport_parts: [], reply_quote: null, referral: null, shared_posts: null, ...extra });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const thread = (m: Record<string, unknown>, reason: any = null) => mobileThread(conversation as any, [message(m)] as any, [], reason);

describe("the conversation the native app reads", () => {
  it("gives a voice message's words even when its link expired, and says when it was not heard", () => {
    const [m] = thread({ media: [{ kind: "audio", sourceUrl: null, transcript: "A e keni të kuqe?" }, { kind: "video", sourceUrl: "https://cdn/v.mp4", transcriptFailure: "too_large" },
      { kind: "audio", sourceUrl: "javascript:x" }] }).messages;
    expect(m.attachments).toEqual([
      { kind: "audio", url: null, filename: null, caption: null, type: null, transcript: "A e keni të kuqe?", notHeard: false, post: null },
      { kind: "video", url: "https://cdn/v.mp4", filename: null, caption: null, type: null, transcript: null, notHeard: true, post: null },
    ]);
  });

  it("names the ad the conversation came from, the business's shared post and the photo a reply points at", () => {
    const [m] = thread({
      media: [{ kind: "share", sourceUrl: "https://cdn/p.jpg" }],
      shared_posts: { 0: { imageUrl: "https://ig/p.jpg", permalink: "https://instagram.com/p/1" }, story: { imageUrl: "https://ig/s.jpg", permalink: null } },
      referral: { source: "ADS", adTitle: "Puzzle me foto", ref: null, adId: "123" },
      reply_to: { story: { id: "99999", url: "https://cdn/story" } },
    }).messages;
    expect(m.attachments[0].post).toEqual({ imageUrl: "https://ig/p.jpg", permalink: "https://instagram.com/p/1" });
    expect(m.referral).toEqual({ source: "ADS", adTitle: "Puzzle me foto", ref: null, adId: "123" });
    expect(m.replyTo).toEqual({ story: { id: "99999", url: "https://cdn/story", post: { imageUrl: "https://ig/s.jpg", permalink: null } } });
    const [quoted] = thread({ reply_quote: { messageId: "q", body: null, direction: "outbound", deleted: false, images: ["https://cdn/a.jpg", "data:x"] } }).messages;
    expect(quoted.replyTo).toEqual({ messageId: "q", body: null, deleted: false, images: ["https://cdn/a.jpg"] });
  });

  it("says why the Agent stopped only in a paused conversation", () => {
    expect(thread({}, "staff_replied").conversation.pauseReason).toBe("staff_replied");
    expect(mobileThread({ ...conversation, status: "open" } as never, [], [], "handoff").conversation.pauseReason).toBeNull();
  });
});
