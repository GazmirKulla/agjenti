import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ admin: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({ id: "actor" }), isPlatformAdmin: m.admin }));
vi.mock("@/lib/business-assistant/attention-pilot", () => ({ saveFeatureSwitch: m.save }));
import { POST } from "./route";
const target = "https://local.test/api/admin/businesses/tenant/features";
function call(body: unknown = { feature: "proactive_actions", enabled: true }, origin = "https://local.test") {
  return POST(new Request(target, { method: "POST", headers: { origin }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "tenant" }) });
}
beforeEach(() => { vi.clearAllMocks(); m.admin.mockResolvedValue(true); m.save.mockResolvedValue({ data: true, error: null }); });
it("requires a same-origin signed-in platform admin, a known switch and a boolean", async () => {
  expect((await call(undefined, "https://foreign.test")).status).toBe(403);
  m.admin.mockResolvedValueOnce(false);
  expect((await call()).status).toBe(403);
  expect((await call({ feature: "proactive_actions", enabled: "yes" })).status).toBe(400);
  expect((await call({ feature: "attention_understanding", enabled: true })).status).toBe(400);
  expect((await call({ feature: "auto_reply", enabled: true })).status).toBe(400);
  expect(m.save).not.toHaveBeenCalled();
});
it("switches the one business as the authenticated admin", async () => {
  expect(await (await call({ feature: "reference_context", enabled: true })).json()).toEqual({ feature: "reference_context", enabled: true });
  expect(m.save).toHaveBeenCalledWith("tenant", "actor", "reference_context", true);
});
it("says what is missing when vision is asked for without references, and fails closed otherwise", async () => {
  m.save.mockResolvedValueOnce({ data: null, error: { message: "reference_context_required" } });
  const refused = await call({ feature: "reference_vision", enabled: true });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toContain("Postimi, reklama dhe story");
  m.save.mockResolvedValueOnce({ data: null, error: { message: "unauthorized" } });
  expect((await call()).status).toBe(503);
});
