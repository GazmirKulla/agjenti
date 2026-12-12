import { expect, it } from "vitest";
import { pauseReason } from "./pause-reason";

const at = (minute: number) => `2026-12-12T13:${String(minute).padStart(2, "0")}:00Z`;
const job = (id: number, status: string, extra: { reply?: string; handoff_requested?: boolean } = {}) =>
  ({ id, status, created_at: at(id), reply: null, handoff_requested: false, ...extra });

it("names the failed reply, even when the previous reply was sent after the failed message arrived", () => {
  expect(pauseReason({ job: job(11, "failed"), lastSent: job(10, "sent", { reply: "Adresa?" }) })).toBe("reply_failed");
});
it("separates a reply that was prepared but not confirmed as sent", () => {
  expect(pauseReason({ job: job(11, "uncertain", { reply: "Po" }) })).toBe("send_failed");
  expect(pauseReason({ job: job(11, "failed", { reply: "Po" }) })).toBe("send_failed");
});
it("does not repeat an earlier failure once the agent replied again", () => {
  expect(pauseReason({ job: job(11, "failed"), lastSent: job(12, "sent") })).toBe("unrecorded");
  expect(pauseReason({ staffAt: at(9), lastSent: job(12, "sent") })).toBe("unrecorded");
});
it("names the staff's message when it is the latest event", () => {
  expect(pauseReason({ staffAt: at(20), job: job(11, "failed") })).toBe("staff_replied");
  expect(pauseReason({ staffAt: at(5), job: job(11, "failed") })).toBe("reply_failed");
});
it("gives a hand-off its own recorded cause, never an older one", () => {
  const lastSent = job(12, "sent", { handoff_requested: true });
  expect(pauseReason({ lastSent, handoff: { reason: "complaint", created_at: at(13) } })).toBe("handoff_complaint");
  expect(pauseReason({ lastSent, handoff: { reason: "complaint", created_at: at(3) } })).toBe("handoff");
  expect(pauseReason({ lastSent, handoff: null })).toBe("handoff");
});
