import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), profile: vi.fn(), orders: vi.fn(), booking: vi.fn() }));
vi.mock("@/lib/auth/request", async (original) => ({ ...(await original<typeof import("@/lib/auth/request")>()), getRequestUser: m.user }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: m.access }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: m.profile }));
vi.mock("@/lib/agents/behavior", () => ({ storeAgentBehavior: m.orders }));
vi.mock("@/lib/calendar/agent-booking", () => ({ storeAgentBooking: m.booking }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { POST } from "./route";
const post = (body: object, headers: Record<string, string> = { authorization: "Bearer token" }) =>
  POST(new Request("http://localhost/api/mobile/agent-action", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue({ id: "user" });
  m.access.mockResolvedValue({ business: { id: "business", slug: "studio" } });
  m.profile.mockResolvedValue({ enabledModules: ["orders", "bookings", "inbox"] });
  m.orders.mockResolvedValue({ behavior: {} });
});

it("switches only what was asked, through the website's own settings", async () => {
  expect((await post({ slug: "studio", action: "orders", enabled: false })).status).toBe(200);
  expect(m.orders).toHaveBeenCalledWith("business", "user", { orders: false });
  expect(m.booking).not.toHaveBeenCalled();
  expect((await post({ slug: "studio", action: "bookings", enabled: true })).status).toBe(200);
  expect(m.booking).toHaveBeenCalledWith("business", "user", true, false);
  expect(m.orders).toHaveBeenCalledTimes(1);
  expect((await post({ slug: "studio", action: "handoff", enabled: false })).status).toBe(200);
  expect(m.orders).toHaveBeenLastCalledWith("business", "user", { escalation: "off" });
});

it("says why a change was not saved", async () => {
  m.orders.mockResolvedValue({ error: "Vetëm pronari mund ta ndryshojë këtë." });
  const refused = await post({ slug: "studio", action: "orders", enabled: false });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toContain("pronari");
  m.booking.mockRejectedValue(new Error("Cilësimi ndryshoi."));
  expect((await post({ slug: "studio", action: "bookings", enabled: true })).status).toBe(409);
});

it("refuses without a token, for another business, an unknown action or a module that is off", async () => {
  const valid = { slug: "studio", action: "orders", enabled: false };
  expect((await post(valid, {})).status).toBe(401);
  expect((await post({ ...valid, action: "products" })).status).toBe(400);
  expect((await post({ ...valid, enabled: "no" })).status).toBe(400);
  m.profile.mockResolvedValue({ enabledModules: ["products"] });
  expect((await post(valid)).status).toBe(403);
  m.access.mockResolvedValue(null);
  expect((await post(valid)).status).toBe(403);
  expect(m.orders).not.toHaveBeenCalled();
});
