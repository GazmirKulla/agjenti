import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ReadonlyURLSearchParams, useSearchParams } from "next/navigation";
import Page from "./page";
import { legacyDashboardProfile } from "@/lib/dashboard/profile/legacy";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";

vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useSearchParams: vi.fn(),
}));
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
vi.mock("@/components/agents/training-memory", () => ({
  TrainingMemory: () => createElement("section", { id: "memory-panel" }),
}));
vi.mock("@/components/workflows/workflow-settings", () => ({
  WorkflowSettings: ({ query }: { query: { flow?: string } }) =>
    createElement("section", { id: "workflows-panel", "data-flow": query.flow }),
}));

async function render(tab: string, modules: ("orders" | "bookings" | "workflows")[], flow?: string) {
  vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams({ tab }));
  vi.mocked(loadNavigationProfile).mockResolvedValue({
    ...legacyDashboardProfile, enabledModules: modules, navigationItems: modules,
  });
  const page = await Page({ params: Promise.resolve({ slug: "shop" }), searchParams: Promise.resolve({ tab, flow }) });
  return renderToStaticMarkup(page);
}

it.each(["communication", "orders", "bookings", "workflows", "memory"])("keeps the %s tab inside Sjellja", async (tab) => {
  const html = await render(tab, ["orders", "bookings", "workflows"], "selected-flow");
  expect(html).toContain("<h1>Sjellja</h1>");
  const buttons = html.match(/<button[^>]+role="tab"[^>]*>.*?<\/button>/g) ?? [];
  expect(buttons).toHaveLength(5);
  expect(buttons.every(button => /<svg[^>]*aria-hidden="true"/.test(button))).toBe(true);
  const selected = buttons.filter(button => button.includes('aria-selected="true"'));
  expect(selected).toHaveLength(1);
  expect(selected[0]).toContain(`-tab-${tab}"`);
  expect(html.match(/id="(communication|orders|bookings|workflows|memory)-panel"/g)).toEqual([`id="${tab}-panel"`]);
  if (tab === "workflows") expect(html).toContain('data-flow="selected-flow"');
});

it.each(["workflows", "orders", "unknown"])("falls back to communication when %s is unavailable", async (tab) => {
  const html = await render(tab, []);
  expect(html).toContain('id="communication-panel"');
  // Communication and Preferencat dhe shembujt are always there.
  expect(html.match(/role="tab"/g)).toHaveLength(2);
  expect(html).toContain('aria-selected="true"');
});
