import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ admin: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({ id: "actor" }), isPlatformAdmin: m.admin }));
vi.mock("@/lib/business-assistant/attention-pilot", () => ({ saveAttentionUnderstanding: m.save }));
import { POST } from "./route";
const target = "https://local.test/api/admin/businesses/tenant/attention-understanding";
function call(body: unknown = { enabled: true }, origin = "https://local.test") {
  return POST(new Request(target, { method: "POST", headers: { origin }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "tenant" }) });
}
beforeEach(() => { vi.clearAllMocks(); m.admin.mockResolvedValue(true); m.save.mockResolvedValue({ data: true, error: null }); });
it("requires a same-origin signed-in platform admin and a boolean", async () => {
  expect((await call({ enabled: true }, "https://foreign.test")).status).toBe(403);
  m.admin.mockResolvedValueOnce(false);
  expect((await call()).status).toBe(403);
  expect((await call({ enabled: "yes" })).status).toBe(400);
  expect(m.save).not.toHaveBeenCalled();
});
it("switches the one business as the authenticated admin", async () => {
  expect(await (await call()).json()).toEqual({ enabled: true });
  expect(m.save).toHaveBeenCalledWith("tenant", "actor", true);
  m.save.mockResolvedValue({ data: null, error: { message: "unauthorized" } });
  expect((await call()).status).toBe(503);
});
