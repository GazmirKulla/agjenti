import { expect, it } from "vitest";
import { conversationFacts, conversationName } from "./conversation-reader";

const conversation = { id: "6bf17210-3114-41fb-81dd-dd734a73b84b", participant_display_name: null, participant_username: "faqekuqe_", channel: "instagram",
  status: "paused", last_message_at: "2026-12-19T20:57:01Z", customer_id: null };
const message = (id: string, source: string, body: string | null, extra: Record<string, unknown> = {}) =>
  ({ id, source, body, media: null, customer_deleted_at: null, created_at: `2026-12-19T20:5${id}:00Z`, ...extra });

it("names a chat by the account's name, else its @username", () => {
  expect(conversationName(conversation)).toBe("@faqekuqe_");
  expect(conversationName({ participant_display_name: " Diana Pergega ", participant_username: "diana_pergega" })).toBe("Diana Pergega");
  expect(conversationName({ participant_display_name: null, participant_username: null })).toBe("Klient pa emër");
});

it("reads the newest messages oldest first: the customer's words as quotes, the business's as its record", () => {
  // As read: newest first.
  const facts = conversationFacts("zana", conversation, [
    message("4", "staff", null, { media: [{ kind: "share", caption: "Na jep 7 ditë", url: "https://x" }] }),
    message("3", "agent", "Çfarë madhësie dëshironi?"),
    message("2", "customer", "Sa kushton puzzle 30×40?"),
    message("1", "customer", "Mesazh i fshirë", { customer_deleted_at: "2026-12-19T21:00:00Z" }),
    message("0", "system", "Biseda u hap"),
  ], true);
  expect(facts[0]).toMatchObject({ class: "verified", values: { conversation: "@faqekuqe_", username: "@faqekuqe_", channel: "instagram", savedCustomer: false,
    messagesRead: 3, olderMessagesNotRead: true }, cite: { type: "conversation", href: "/b/zana/inbox/6bf17210-3114-41fb-81dd-dd734a73b84b" } });
  expect(facts.slice(1)).toEqual([
    expect.objectContaining({ class: "customer_declared", quote: "Sa kushton puzzle 30×40?", values: { from: "klienti" } }),
    expect.objectContaining({ class: "verified", text: "Çfarë madhësie dëshironi?", values: { from: "agjenti" } }),
    // Media by its kind only: never the caption or the address.
    expect.objectContaining({ class: "verified", values: { from: "biznesi", sent: ["share"] } }),
  ]);
  expect(JSON.stringify(facts)).not.toContain("Na jep 7 ditë");
  expect(JSON.stringify(facts)).not.toContain("Mesazh i fshirë");
});

it("keeps a long message to its first characters", () => {
  const [, fact] = conversationFacts("zana", conversation, [message("1", "customer", "a".repeat(1000))], false);
  expect(fact.quote).toHaveLength(280);
  expect(fact.quote?.endsWith("…")).toBe(true);
});
