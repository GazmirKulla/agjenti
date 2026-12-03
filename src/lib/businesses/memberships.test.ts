import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ memberships: vi.fn(), logos: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ listMemberships: mocks.memberships }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("./logo", () => ({ loadBusinessLogos: mocks.logos }));
import { listMembershipsWithLogos } from "./memberships";

it("adds each business's logo to the user's businesses, and null when it has none", async () => {
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [{ id: "b1", slug: "one" }, { id: "b2", slug: "two" }] });
  mocks.logos.mockResolvedValue(new Map([["b1", "https://logo/b1.jpg"]]));
  const access = await listMembershipsWithLogos("user");
  expect(mocks.logos).toHaveBeenCalledWith({}, ["b1", "b2"]);
  expect(access).toEqual({ admin: false, businesses: [{ id: "b1", slug: "one", logo_url: "https://logo/b1.jpg" }, { id: "b2", slug: "two", logo_url: null }] });
});
