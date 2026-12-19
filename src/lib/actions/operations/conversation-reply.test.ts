import { describe, expect, it } from "vitest";
import { replyPreview, replySubject, replyText, replyWindowOpen } from "./conversation-reply";

describe("conversation.reply", () => {
  it("sends the message as written, trimmed, within its length", () => {
    expect(replyText({ text: "  Po, e kemi në stok.  " })).toBe("Po, e kemi në stok.");
    expect(() => replyText({ text: "   " })).toThrow(/Shkruaj mesazhin/);
    expect(() => replyText({ text: "a".repeat(2001) })).toThrow(/2000/);
    expect(() => replyText({})).toThrow();
  });
  it("allows a message only within the channel's window, as the send does", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    expect(replyWindowOpen("instagram", ago(24 * 6), now)).toBe(true);
    expect(replyWindowOpen("instagram", ago(24 * 7 + 1), now)).toBe(false);
    expect(replyWindowOpen("whatsapp", ago(23), now)).toBe(true);
    expect(replyWindowOpen("whatsapp", ago(25), now)).toBe(false);
    expect(replyWindowOpen("instagram", null, now)).toBe(false);
    expect(replyWindowOpen("web", ago(1), now)).toBe(false);
  });
  it("shows to whom, where and the message before it is sent", () => {
    expect(replySubject({ participant_display_name: null, participant_username: "faqekuqe_" })).toBe("@faqekuqe_");
    const preview = replyPreview("@faqekuqe_", { channel: "instagram" }, { text: "Përshëndetje!" });
    expect(preview.fields).toEqual([{ label: "Mesazhi në Instagram", before: "—", after: "Përshëndetje!" }]);
    expect(preview.notice).toMatch(/Agjenti ndalet/);
  });
});
