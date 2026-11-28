import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Page from "./page";
import { legacyDashboardProfile } from "@/lib/dashboard/profile/legacy";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";

vi.mock("@/lib/tenant/access", () => ({
  getSessionUser: async () => ({ id: "owner" }),
  requireBusinessAccess: async () => ({ business: { id: "business", slug: "shop" } }),
}));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadNavigationProfile: vi.fn() }));
vi.mock("@/components/agents/behavior-communication", () => ({
  BehaviorCommunication: () => createElement("section", { id: "communication-panel" }),
}));
vi.mock("@/components/agents/behavior-orders", () => ({
  BehaviorOrders: () => createElement("section", { id: "orders-panel" }),
}));
vi.mock("@/components/agents/behavior-bookings", () => ({
  BehaviorBookings: () => createElement("section", { id: "bookings-panel" }),
}));
vi.mock("@/components/workflows/workflow-settings", () => ({
  WorkflowSettings: ({ query }: { query: { flow?: string } }) =>
    createElement("section", { id: "workflows-panel", "data-flow": query.flow }),
}));

async function render(tab: string, modules: ("orders" | "bookings" | "workflows")[], flow?: string) {
  vi.mocked(loadNavigationProfile).mockResolvedValue({
    ...legacyDashboardProfile, enabledModules: modules, navigationItems: modules,
  });
  const page = await Page({ params: Promise.resolve({ slug: "shop" }), searchParams: Promise.resolve({ tab, flow }) });
  return renderToStaticMarkup(page);
}

it.each(["communication", "orders", "bookings", "workflows"])("keeps the %s tab inside Sjellja", async (tab) => {
  const html = await render(tab, ["orders", "bookings", "workflows"], "selected-flow");
  expect(html).toContain("<h1>Sjellja</h1>");
  expect(html.match(/href="\/b\/shop\/agents\/process\?tab=[^"]+"/g)).toHaveLength(4);
  expect(html).toContain(`aria-current="page" href="/b/shop/agents/process?tab=${tab}"`);
  expect(html.match(/id="[^"]+-panel"/g)).toEqual([`id="${tab}-panel"`]);
  if (tab === "workflows") expect(html).toContain('data-flow="selected-flow"');
});

it.each(["workflows", "orders", "unknown"])("falls back to communication when %s is unavailable", async (tab) => {
  const html = await render(tab, []);
  expect(html).toContain('id="communication-panel"');
  expect(html).not.toMatch(/\?tab=(workflows|orders|bookings)/);
});
