import { expect, it } from "vitest";
import { inboxHistory, type InboxHistoryMessage } from "./inbox-history";
const row = (body: string, source = "customer", delivery_status = "sent", external_message_id = body): InboxHistoryMessage => ({ body, source, direction: source === "customer" ? "inbound" : "outbound", delivery_status, external_message_id });

it("keeps staff and paused customer context, excluding this batch and failed output", () => {
  const history = inboxHistory([
    row("Vazhdo"), row("Ju lutem"), row("Adresa u sqarua", "staff"), row("Nuk mbërriti", "staff", "failed"),
    row("Kam një pyetje tjetër"), row("Biseda iu kalua stafit", "agent"), row("Dua staf"),
  ], new Set(["Vazhdo", "Ju lutem"]));
  expect(history.staffReplied).toBe(true);
  expect(history.messages).toEqual([
    { role: "user", content: "Dua staf" }, { role: "assistant", content: "Biseda iu kalua stafit" },
    { role: "user", content: "Kam një pyetje tjetër" }, { role: "assistant", content: "Adresa u sqarua", author: "staff" },
  ]);
});
it("does not mistake an older staff reply for a new takeover after AI has replied", () => {
  expect(inboxHistory([row("Vazhdojmë", "agent"), row("Stafi", "staff")], new Set()).staffReplied).toBe(false);
});
it("retains the existing history bounds", () => {
  const history = inboxHistory(Array.from({ length: 30 }, (_, i) => row(`${i}`.repeat(1500))), new Set());
  expect(history.messages).toHaveLength(10);
  expect(history.messages.every(message => message.content.length === 1200)).toBe(true);
});
it("campaigns and preference receipts do not become human takeover signals", () => {
  expect(inboxHistory([{ ...row("Offer", "staff"), sent_via: "campaign" }], new Set()).staffReplied).toBe(false);
  expect(inboxHistory([{ ...row("Unsubscribed", "staff"), sent_via: "marketing_preference" }], new Set()).staffReplied).toBe(false);
});
it("keeps when each message was written and who on the business's side wrote it, as data", () => {
  const history = inboxHistory([
    { ...row("Ofertë", "staff"), sent_via: "campaign", created_at: "2026-12-03T18:31:00.000Z" },
    { ...row("Preferencat u ruajtën", "staff"), sent_via: "marketing_preference", created_at: "2026-12-03T18:30:00.000Z" },
    { ...row("Më dërgo adresën", "staff"), created_at: "2026-12-03T18:29:00.000Z" },
    { ...row("Dërgesa kushton 200", "agent"), created_at: "2026-12-03T18:28:00.000Z" },
    { ...row("Sa kushton dërgesa?"), created_at: "2026-12-03T18:27:00.000Z" },
  ], new Set());
  expect(history.messages).toEqual([
    { role: "user", content: "Sa kushton dërgesa?", at: Date.parse("2026-12-03T18:27:00.000Z") },
    { role: "assistant", content: "Dërgesa kushton 200", at: Date.parse("2026-12-03T18:28:00.000Z") },
    { role: "assistant", content: "Më dërgo adresën", at: Date.parse("2026-12-03T18:29:00.000Z"), author: "staff" },
    { role: "assistant", content: "Preferencat u ruajtën", at: Date.parse("2026-12-03T18:30:00.000Z"), author: "offer_preferences" },
    { role: "assistant", content: "Ofertë", at: Date.parse("2026-12-03T18:31:00.000Z"), author: "campaign" },
  ]);
});
