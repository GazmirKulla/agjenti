import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ record: vi.fn(), authorize: vi.fn() }));
vi.mock("@/lib/business-assistant/attention-understanding-service", () => ({
  READING_CHOICES: ["followed", "useful", "not_useful", "incorrect"], recordReadingFeedback: m.record }));
vi.mock("@/lib/business-assistant/attention-subjects", () => ({ authorizeAttentionSource: m.authorize }));
import { BriefingError } from "@/lib/business-assistant/briefing";
import { POST } from "./route";
const target = "https://local.test/api/business-assistant/attention/reading-feedback";
const call = (body: unknown, origin = "https://local.test") => POST(new Request(target, { method: "POST", headers: { origin }, body: JSON.stringify(body) }));
const item = "unanswered:11111111-2222-3333-4444-555555555555", reading = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
beforeEach(() => { vi.clearAllMocks(); m.authorize.mockResolvedValue({ businessId: "b1", userId: "u1" }); m.record.mockResolvedValue(undefined); });

it("refuses a cross-origin or malformed request before reading anything", async () => {
  expect((await call({ slug: "s", item, reading, choice: "useful" }, "https://foreign.test")).status).toBe(403);
  for (const body of [{ slug: "s", item, reading, choice: "great" }, { slug: "s", item, reading: "r1", choice: "useful" }, { slug: "s", reading, choice: "useful" }])
    expect((await call(body)).status).toBe(400);
  expect(m.authorize).not.toHaveBeenCalled();
});

it("records for the authorized item and passes refusals through", async () => {
  expect((await call({ slug: "s", item, reading, choice: "followed" })).status).toBe(200);
  expect(m.authorize).toHaveBeenCalledWith("s", item, expect.any(Request));
  expect(m.record).toHaveBeenCalledWith({ businessId: "b1", userId: "u1" }, item, reading, "followed");
  m.authorize.mockRejectedValueOnce(new BriefingError(403));
  expect((await call({ slug: "s", item, reading, choice: "useful" })).status).toBe(403);
  m.record.mockRejectedValueOnce(new BriefingError(404));
  expect((await call({ slug: "s", item, reading, choice: "useful" })).status).toBe(404);
  m.record.mockRejectedValueOnce(new Error("db down"));
  expect((await call({ slug: "s", item, reading, choice: "useful" })).status).toBe(503);
});
