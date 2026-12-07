import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ understand: vi.fn(), authorize: vi.fn() }));
vi.mock("@/lib/business-assistant/attention-understanding-service", () => ({ understandAttentionItem: m.understand, readingFeedbackAvailable: async () => false }));
vi.mock("@/lib/business-assistant/attention-subjects", () => ({ authorizeAttentionSource: m.authorize }));
import { BriefingError } from "@/lib/business-assistant/briefing";
import { POST } from "./route";
const target = "https://local.test/api/business-assistant/attention/understand";
const call = (body: unknown, origin = "https://local.test") => POST(new Request(target, { method: "POST", headers: { origin }, body: JSON.stringify(body) }));
const item = "unanswered:11111111-2222-3333-4444-555555555555";
beforeEach(() => { vi.clearAllMocks(); m.authorize.mockResolvedValue({ businessId: "b1" }); m.understand.mockResolvedValue({ understanding: { outcome: "no_action_needed" }, reused: false }); });

it("refuses a cross-origin or malformed request before reading anything", async () => {
  expect((await call({ slug: "s", item }, "https://foreign.test")).status).toBe(403);
  expect((await call({ slug: "s" })).status).toBe(400);
  expect((await call({ slug: "s", item: "x".repeat(201) })).status).toBe(400);
  expect(m.understand).not.toHaveBeenCalled();
  expect(m.authorize).not.toHaveBeenCalled();
});

it("answers with the reading and passes the service's refusals through", async () => {
  const ok = await call({ slug: "s", item });
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toBe("private, no-store");
  expect(m.authorize).toHaveBeenCalledWith("s", item, expect.any(Request));
  expect(m.understand).toHaveBeenCalledWith({ businessId: "b1" }, "s", item);
  m.authorize.mockRejectedValueOnce(new BriefingError(403));
  expect((await call({ slug: "s", item })).status).toBe(403);
  m.understand.mockRejectedValueOnce(new BriefingError(403));
  expect((await call({ slug: "s", item })).status).toBe(403);
  m.understand.mockRejectedValueOnce(new Error("db down"));
  expect((await call({ slug: "s", item })).status).toBe(503);
});
