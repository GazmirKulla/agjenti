import { describe, expect, it } from "vitest";
import { businessFromPath, homeForAccess } from "./destination";
describe("role destination", () => {
  it("sends admins directly to platform even with businesses", () =>
    expect(homeForAccess({ admin: true, businesses: [{ slug: "zana" }] })).toBe(
      "/admin",
    ));
  it("sends members to their assigned business", () =>
    expect(homeForAccess({ admin: false, businesses: [{ slug: "own" }] })).toBe(
      "/b/own",
    ));
  it("does not expose a business to unassigned users", () =>
    expect(homeForAccess({ admin: false, businesses: [] })).toBe(
      "/onboarding",
    ));
  it("opens the business opened last, if it is still theirs", () => {
    const access = { admin: false, businesses: [{ slug: "first" }, { slug: "last" }] };
    expect(homeForAccess(access, "last")).toBe("/b/last");
    expect(homeForAccess(access, "someone-elses")).toBe("/b/first");
    expect(homeForAccess(access, null)).toBe("/b/first");
  });
  it("reads the business from its pages only", () => {
    expect(businessFromPath("/b/zana/orders")).toBe("zana");
    expect(businessFromPath("/b/zana")).toBe("zana");
    expect(businessFromPath("/admin")).toBeNull();
    expect(businessFromPath("/api/b/zana")).toBeNull();
  });
});
