import { describe, expect, it } from "vitest";
import { conversationNoticeHref, noticeConversationId, withNoticeSubjects } from "./notice-subject";

const id = "e2d6dd69-ca41-4a26-ba45-4df308d3fb04";

describe("noticeConversationId", () => {
  it("reads back the conversation of the link every writer builds", () => {
    expect(noticeConversationId("filiz", conversationNoticeHref("filiz", id))).toBe(id);
  });
  it("ignores another business's link, a sub-page, the inbox itself and anything that is not a conversation id", () => {
    expect(noticeConversationId("filiz", conversationNoticeHref("zana", id))).toBeNull();
    expect(noticeConversationId("filiz", `${conversationNoticeHref("filiz", id)}/customer`)).toBeNull();
    expect(noticeConversationId("filiz", "/b/filiz/inbox")).toBeNull();
    expect(noticeConversationId("filiz", "/b/filiz/inbox/not-a-uuid")).toBeNull();
    expect(noticeConversationId("filiz", "/b/filiz/agents/learn?tab=shqyrtim")).toBeNull();
    expect(noticeConversationId("filiz", null)).toBeNull();
  });
});

describe("withNoticeSubjects", () => {
  function fakeDb(rows: unknown[]) {
    const calls: { column: string; value: unknown }[] = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { calls.push({ column, value }); return query; },
      in: (column: string, value: unknown) => { calls.push({ column, value }); return Promise.resolve({ data: rows, error: null }); },
    };
    return { db: { from: () => query } as never, calls };
  }

  it("shows the conversation's customer and channel, reading only this business's conversations", async () => {
    const { db, calls } = fakeDb([{ id, channel: "instagram", participant_display_name: "Ana", participant_username: "ana", participant_avatar_path: null, participant_avatar_checked_at: null, customers: null }]);
    const [withCustomer, general] = await withNoticeSubjects(db, "biz-1", "filiz", [
      { href: conversationNoticeHref("filiz", id) }, { href: "/b/filiz/agents/learn" },
    ]);
    expect(withCustomer.subject).toEqual({ name: "Ana", channel: "instagram", avatarUrl: null });
    expect(general.subject).toBeNull();
    expect(calls).toContainEqual({ column: "business_id", value: "biz-1" });
    expect(calls).toContainEqual({ column: "id", value: [id] });
  });

  it("keeps a notice general when its conversation is not found, and ignores another business's customer record", async () => {
    const { db } = fakeDb([{ id, channel: "whatsapp", participant_display_name: null, participant_username: null, participant_avatar_path: null, participant_avatar_checked_at: null, customers: { business_id: "other", display_name: "Wrong", username: null } }]);
    const [found, missing] = await withNoticeSubjects(db, "biz-1", "filiz", [
      { href: conversationNoticeHref("filiz", id) }, { href: conversationNoticeHref("filiz", "11111111-1111-4111-8111-111111111111") },
    ]);
    expect(found.subject?.name).not.toBe("Wrong");
    expect(found.subject?.channel).toBe("whatsapp");
    expect(missing.subject).toBeNull();
  });
});
