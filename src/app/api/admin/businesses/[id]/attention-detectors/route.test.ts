import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ admin: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({ id: "actor" }), isPlatformAdmin: m.admin }));
vi.mock("@/lib/business-assistant/attention-pilot", () => ({ saveAttentionPilot: m.save }));
import { POST } from "./route";
const target = "https://local.test/api/admin/businesses/tenant/attention-detectors";
const change = { detectors: ["unanswered_customer"], revision: 1 };
function call(body = change, origin = "https://local.test") {
  return POST(new Request(target, { method: "POST", headers: { origin }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "tenant" }) });
}
beforeEach(() => { vi.clearAllMocks(); m.admin.mockResolvedValue(true); m.save.mockResolvedValue({data:2,error:null}); });
it("requires a same-origin signed-in admin and known detector IDs", async () => {
  expect((await call(change,"https://foreign.test")).status).toBe(403);
  m.admin.mockResolvedValueOnce(false);
  expect((await call()).status).toBe(403);
  expect((await call({ detectors:["unknown"],revision:1 })).status).toBe(400);
  expect(m.save).not.toHaveBeenCalled();
});
it("passes the authenticated actor and configuration version and returns stale writes as conflicts", async () => {
  expect(await (await call()).json()).toEqual({revision:2});
  expect(m.save).toHaveBeenCalledWith("tenant","actor",["unanswered_customer"],1);
  m.save.mockResolvedValue({error:{message:"stale_configuration"}});
  expect((await call()).status).toBe(409);
});
