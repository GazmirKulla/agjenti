import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ state: vi.fn(), exchange: vi.fn(), subscribe: vi.fn(), settings: vi.fn(), enqueue: vi.fn(), from: vi.fn(), after: vi.fn(), saved: { error: null as object | null }, earlierScan: null as object | null }));
vi.mock("@/lib/instagram/oauth", () => ({ verifyOAuthState: m.state, exchangeInstagramCode: m.exchange, subscribeInstagramAccountWebhooks: m.subscribe }));
vi.mock("@/lib/crypto/tokens", () => ({ encryptSecret: () => "encrypted" }));
vi.mock("@/lib/platform/settings", () => ({ getAppSettings: m.settings }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: m.from }) }));
vi.mock("@/lib/discovery/queue", () => ({ enqueueDiscovery: m.enqueue, runDiscoveryQueue: vi.fn() }));
vi.mock("next/server", () => ({ after: m.after, NextResponse: { redirect: (url: URL) => new Response(null, { status: 307, headers: { location: url.href } }) } }));
import { GET } from "./route";
const request = () => new Request("http://localhost/api/instagram/oauth/callback?state=valid&code=valid");
beforeEach(() => {
  vi.clearAllMocks(); m.saved.error = null;
  m.state.mockReturnValue({ businessId: "business", userId: "verified-user" });
  m.exchange.mockResolvedValue({ userId: "ig-user", accessToken: "SECRET-TOKEN", username: "studio" });
  m.subscribe.mockResolvedValue({ ok: true }); m.settings.mockResolvedValue({ onboarding_enabled: true }); m.enqueue.mockResolvedValue("job");
  m.earlierScan = null;
  m.from.mockImplementation((table: string) => {
    if (table === "business_discovery_jobs") { const j = { select: () => j, eq: () => j, neq: () => j, limit: () => j, maybeSingle: async () => ({ data: m.earlierScan }) }; return j; }
    const q = { update: () => q, eq: () => q, neq: async () => ({ error: null }), upsert: async () => m.saved, select: () => q, maybeSingle: async () => ({ data: { slug: "studio" } }) }; return q;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
describe("Instagram discovery handoff", () => {
  it("queues analysis only after the connection is stored, then redirects to sources", async () => {
    const response = await GET(request());
    expect(response.headers.get("location")).toBe("http://localhost/b/studio/sources?connected=1");
    expect(m.enqueue).toHaveBeenCalledWith("business", "verified-user", "instagram");
    expect(m.after).toHaveBeenCalled();
  });
  it("leaves the connection usable when discovery fails and honors disabled automatic onboarding", async () => {
    m.enqueue.mockRejectedValue(new Error("queue unavailable"));
    expect((await GET(request())).headers.get("location")).toBe("http://localhost/b/studio/instagram?connected=1");
    m.enqueue.mockClear(); m.settings.mockResolvedValue({ onboarding_enabled: false });
    expect((await GET(request())).headers.get("location")).toBe("http://localhost/b/studio/instagram?connected=1");
    expect(m.enqueue).not.toHaveBeenCalled();
  });
  it("returns to the onboarding channel step and does not scan again a business read by username", async () => {
    m.state.mockReturnValue({ businessId: "business", userId: "verified-user", returnTo: "onboarding" });
    m.earlierScan = { id: "username-scan" };
    expect((await GET(request())).headers.get("location")).toBe("http://localhost/onboarding/channel?slug=studio&connected=1");
    expect(m.enqueue).not.toHaveBeenCalled();
  });
  it("never falls back to another business when the connected business has no slug", async () => {
    m.from.mockImplementation((table: string) => {
      if (table === "business_discovery_jobs") { const j = { select: () => j, eq: () => j, neq: () => j, limit: () => j, maybeSingle: async () => ({ data: null }) }; return j; }
      const q = { update: () => q, eq: () => q, neq: async () => ({ error: null }), upsert: async () => m.saved, select: () => q, maybeSingle: async () => ({ data: null }) }; return q;
    });
    expect((await GET(request())).headers.get("location")).toBe("http://localhost/auth/continue?ig=connected");
  });
  it("does not queue work or report success when connection storage fails", async () => {
    m.saved.error = { code: "database_error" };
    expect((await GET(request())).headers.get("location")).toBe("http://localhost/auth/continue?ig=error");
    expect(m.enqueue).not.toHaveBeenCalled();
  });
});
describe("Instagram connect started from the native app", () => {
  it("returns to agjenti://instagram with the outcome and slug, after storing the connection", async () => {
    m.state.mockReturnValue({ businessId: "business", userId: "verified-user", returnTo: "app" });
    expect((await GET(request())).headers.get("location")).toBe("agjenti://instagram?ig=connected&slug=studio");
    expect(m.enqueue).toHaveBeenCalledWith("business", "verified-user", "instagram");
  });
  it("tells the app when the webhook subscription failed or the connection was not stored", async () => {
    m.state.mockReturnValue({ businessId: "business", userId: "verified-user", returnTo: "app" });
    m.subscribe.mockResolvedValue({ ok: false, error: "x" });
    expect((await GET(request())).headers.get("location")).toBe("agjenti://instagram?ig=connected&slug=studio&webhook_sub=error");
    m.saved.error = { code: "database_error" };
    expect((await GET(request())).headers.get("location")).toBe("agjenti://instagram?ig=error");
  });
  it("returns a refusal to the app, but keeps the web page for a browser start", async () => {
    m.state.mockReturnValue({ businessId: "business", userId: "verified-user", returnTo: "app" });
    const denied = new Request("http://localhost/api/instagram/oauth/callback?state=valid&error=access_denied");
    expect((await GET(denied)).headers.get("location")).toBe("agjenti://instagram?ig=denied");
    m.state.mockReturnValue(null);
    expect((await GET(denied)).headers.get("location")).toBe("http://localhost/auth/continue?ig=denied");
    expect(m.exchange).not.toHaveBeenCalled();
  });
});
