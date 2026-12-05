import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/auth/request", async (original) => ({ ...(await original<typeof import("@/lib/auth/request")>()), getRequestUser: m.user }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: m.access }));
vi.mock("@/lib/agents/auto-reply", () => ({ setBusinessAutoReply: m.set }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { POST } from "./route";
const post = (body: object, headers: Record<string, string> = { authorization: "Bearer token" }) =>
  new Request("http://localhost/api/mobile/auto-reply", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks();
  m.user.mockResolvedValue({ id: "user" });
  m.access.mockResolvedValue({ admin: false, business: { id: "business", slug: "studio", auto_reply: false } });
  m.set.mockResolvedValue(undefined);
});
describe("the app's activation switch", () => {
  it("turns automatic replies on through the shared gate, from the current state", async () => {
    const response = await POST(post({ slug: "studio", enabled: true }));
    expect(response.status).toBe(200);
    expect((await response.json()).autoReply).toBe(true);
    expect(m.set).toHaveBeenCalledWith("business", true, false);
  });
  it("passes on why it cannot be switched on yet", async () => {
    m.set.mockRejectedValue(new Error("Lidh Instagram-in më parë."));
    const response = await POST(post({ slug: "studio", enabled: true }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("Lidh Instagram-in më parë.");
  });
  it("refuses without a bearer token, outside the user's businesses, and a malformed request", async () => {
    expect((await POST(post({ slug: "studio", enabled: true }, {}))).status).toBe(401);
    expect((await POST(post({ slug: "studio", enabled: "yes" }))).status).toBe(400);
    m.access.mockResolvedValue(null);
    expect((await POST(post({ slug: "other", enabled: true }))).status).toBe(403);
    expect(m.set).not.toHaveBeenCalled();
  });
});
