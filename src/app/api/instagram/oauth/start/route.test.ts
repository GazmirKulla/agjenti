import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ user: vi.fn(), admin: vi.fn(), member: null as object | null, sign: vi.fn(() => "signed-state") }));
vi.mock("@/lib/auth/request", async (original) => ({ ...(await original<typeof import("@/lib/auth/request")>()), getRequestUser: m.user }));
vi.mock("@/lib/tenant/access", () => ({ isPlatformAdmin: m.admin }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => { const q = { from: () => q, select: () => q, eq: () => q, maybeSingle: async () => ({ data: m.member }) }; return q; } }));
vi.mock("@/lib/instagram/oauth", () => ({ signOAuthState: m.sign, instagramAuthorizeUrl: (state: string) => `https://www.instagram.com/oauth/authorize?state=${state}#weblink` }));
import { POST } from "./route";
const post = (body: object, headers: Record<string, string> = { authorization: "Bearer token" }) =>
  new Request("http://localhost/api/instagram/oauth/start", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.user.mockResolvedValue({ id: "user" }); m.admin.mockResolvedValue(false); m.member = { user_id: "user" }; });
describe("native Instagram connect start", () => {
  it("gives a member the Instagram link with a state that returns to the app", async () => {
    const response = await POST(post({ businessId: "business" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://www.instagram.com/oauth/authorize?state=signed-state#weblink" });
    expect(m.sign).toHaveBeenCalledWith({ businessId: "business", userId: "user", returnTo: "app" });
  });
  it("accepts only a bearer token, never the browser cookie", async () => {
    expect((await POST(post({ businessId: "business" }, {}))).status).toBe(401);
    expect(m.user).not.toHaveBeenCalled();
  });
  it("refuses a business the user does not belong to, and a missing business", async () => {
    m.member = null;
    expect((await POST(post({ businessId: "other" }))).status).toBe(403);
    expect((await POST(post({}))).status).toBe(400);
    expect(m.sign).not.toHaveBeenCalled();
  });
});
