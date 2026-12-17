import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  memberships: vi.fn(),
  profile: vi.fn(),
  aiUsage: vi.fn(),
  billing: vi.fn(),
}));
vi.mock("@/lib/ai/usage-report", async (importOriginal) => ({
  ...(await importOriginal()),
  loadAiUsage: mocks.aiUsage,
}));
vi.mock("@/lib/auth/request", () => ({ getRequestUser: mocks.user }));
vi.mock("@/lib/businesses/memberships", () => ({ listMembershipsWithLogos: mocks.memberships }));
vi.mock("@/lib/dashboard/profile/service", () => ({
  loadNavigationProfile: mocks.profile,
}));
vi.mock("@/lib/billing/service", async (importOriginal) => ({
  ...(await importOriginal()),
  loadBillingUsage: mocks.billing,
}));
import { GET } from "./route";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: "owner", email: "owner@example.test" });
  mocks.memberships.mockResolvedValue({
    businesses: [{ id: "b1", slug: "one", name: "One" }],
  });
  mocks.profile.mockResolvedValue({ enabledModules: ["products", "settings"], navigationItems: ["products", "settings"] });
  mocks.aiUsage.mockResolvedValue(null);
  mocks.billing.mockResolvedValue({ available: 980, plan: "free" });
});
it("requires a verified user before enumerating businesses", async () => {
  mocks.user.mockResolvedValue(null);
  expect(
    (await GET(new Request("https://app.test/api/mobile/bootstrap"))).status,
  ).toBe(401);
  expect(mocks.memberships).not.toHaveBeenCalled();
});
it("returns only allowed businesses and modules without exposing credentials", async () => {
  const response = await GET(
    new Request("https://app.test/api/mobile/bootstrap?userId=attacker"),
  );
  const data = await response.json();
  expect(mocks.memberships).toHaveBeenCalledWith("owner");
  expect(data.businesses).toHaveLength(1);
  expect(
    data.businesses[0].navigation.map((x: { id: string }) => x.id),
  ).toEqual(["campaigns", "products", "settings"]);
  expect(data.user).toEqual({ id: "owner", email: "owner@example.test", canDeleteAccount: true });
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(data.businesses[0].aiUsage).toBeNull();
  expect(data.businesses[0].messagesAvailable).toBe(980);
  expect(data.businesses[0].planName).toBe("Free");
  expect(data.businessCategories).toEqual(
    expect.arrayContaining([
      { id: "retail", label: "Dyqan / Tregti" },
      { id: "other", label: "Tjetër" },
    ]),
  );
  expect(data.businessCategories.map((item: { id: string }) => item.id)).not.toContain("fashion");
});
it("sends the same three Agent destinations as the web menu", async () => {
  mocks.profile.mockResolvedValueOnce({ enabledModules: [], navigationItems: ["workflows", "sources", "agents", "knowledge", "products", "services"] });
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap"))).json();
  const navigation = data.businesses[0].navigation as { id: string; group?: string; path: string; label: string }[];
  expect(navigation.filter((item) => item.group === "agent").map((item) => [item.id, item.label])).toEqual([
    ["agent-learn", "Mëso Agjentin"], ["agent-behavior", "Sjellja"], ["agent-test", "Provo Agjentin"]]);
  expect(navigation.find((item) => item.id === "agent-business")?.group).toBeUndefined();
  expect(navigation.find((item) => item.id === "agent-learn")?.path).toMatch(/\/agents\/learn$/);
  expect(navigation.find((item) => item.id === "agent-test")?.path).toMatch(/\/agents\/test$/);
  expect(navigation.some((item) => item.id === "sources")).toBe(false);
  expect(navigation.find((item) => item.id === "products")?.group).toBeUndefined();
});
it("translates public business categories for the requested language", async () => {
  const data = await (
    await GET(
      new Request("https://app.test/api/mobile/bootstrap", {
        headers: { "X-Agjenti-Language": "en" },
      }),
    )
  ).json();
  expect(data.businessCategories).toEqual(
    expect.arrayContaining([
      { id: "retail", label: "Shop / Retail" },
      { id: "other", label: "Other" },
    ]),
  );
});
it("omits remaining messages when the allowance cannot be read", async () => {
  mocks.billing.mockRejectedValue(Error("billing"));
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap"))).json();
  expect(data.businesses[0].messagesAvailable).toBeUndefined();
});
it("never sends AI token usage to business users: tokens are a platform statistic", async () => {
  mocks.aiUsage.mockResolvedValue({ calls: 7, inputTokens: 100, outputTokens: 20 });
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap"))).json();
  expect(mocks.aiUsage).not.toHaveBeenCalled();
  expect(data.businesses[0].aiUsage).toBeNull();
});
it("reports backend failures instead of fabricating an empty workspace", async () => {
  mocks.profile.mockRejectedValue(Error("db"));
  expect(
    (await GET(new Request("https://app.test/api/mobile/bootstrap"))).status,
  ).toBe(503);
});
it("passes each business's logo to the app, and null when it has none", async () => {
  mocks.memberships.mockResolvedValue({
    businesses: [{ id: "b1", slug: "one", name: "One", logo_url: "https://x.supabase.co/storage/v1/object/public/business-logos/b1/instagram-1.jpg" }, { id: "b2", slug: "two", name: "Two", logo_url: null }],
  });
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap"))).json();
  expect(data.businesses.map((b: { logo_url: string | null }) => b.logo_url)).toEqual(["https://x.supabase.co/storage/v1/object/public/business-logos/b1/instagram-1.jpg", null]);
});
const three = [{ id: "b1", slug: "one", name: "One" }, { id: "b2", slug: "two", name: "Two" }, { id: "b3", slug: "three", name: "Three" }];
it("loads only the business the app opens, by slug or id; the others are the picker list", async () => {
  mocks.memberships.mockResolvedValue({ businesses: three });
  for (const name of ["two", "b2"]) {
    vi.clearAllMocks();
    const data = await (await GET(new Request(`https://app.test/api/mobile/bootstrap?business=${name}`))).json();
    expect(mocks.profile).toHaveBeenCalledTimes(1);
    expect(mocks.profile).toHaveBeenCalledWith("b2");
    expect(mocks.billing).toHaveBeenCalledTimes(1);
    expect(data.businesses.map((b: { id: string; loaded: boolean }) => [b.id, b.loaded])).toEqual([["b1", false], ["b2", true], ["b3", false]]);
    expect(data.businesses[1].navigation.length).toBeGreaterThan(0);
    expect(data.businesses[0].navigation).toBeUndefined();
    expect(data.businesses[0].messagesAvailable).toBeUndefined();
  }
});
it("opens the first business when the named one is not the user's own", async () => {
  mocks.memberships.mockResolvedValue({ businesses: three });
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap?business=someone-elses"))).json();
  expect(mocks.profile).toHaveBeenCalledTimes(1);
  expect(mocks.profile).toHaveBeenCalledWith("b1");
  expect(data.businesses.map((b: { loaded: boolean }) => b.loaded)).toEqual([true, false, false]);
});
it("still loads every business for apps that do not name one, at most four at a time", async () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `b${i}`, slug: `s${i}`, name: `N${i}` }));
  mocks.memberships.mockResolvedValue({ businesses: many });
  let running = 0, most = 0;
  mocks.profile.mockImplementation(async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return { enabledModules: ["products"], navigationItems: ["products"] };
  });
  const data = await (await GET(new Request("https://app.test/api/mobile/bootstrap"))).json();
  expect(mocks.profile).toHaveBeenCalledTimes(10);
  expect(most).toBeLessThanOrEqual(4);
  expect(data.businesses.map((b: { id: string }) => b.id)).toEqual(many.map((b) => b.id));
  expect(data.businesses.every((b: { navigation?: unknown[]; loaded?: boolean }) => b.navigation && b.loaded === undefined)).toBe(true);
});
