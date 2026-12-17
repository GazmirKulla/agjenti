import { expect, it, vi } from "vitest";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecordBrowser } from "@/components/dashboard/record-browser";
import OrdersPage from "./page";

const m = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => m }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({ id: "owner" }), requireBusinessAccess: async () => ({ business: { id: "tenant", name: "Shop" } }) }));
vi.mock("@/lib/dashboard/modules/permissions", () => ({ requireEnabledModule: vi.fn() }));
vi.mock("@/lib/products/stock-history", () => ({ loadOrderStockMovements: async () => new Map() }));
vi.mock("@/lib/couriers/accounts", () => ({ readCourierAccounts: async () => [], COURIER_NAMES: { elite_post: "Elite Post", express24: "Express 24" } }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipments: async () => new Map() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/b/shop/orders", useSearchParams: () => new URLSearchParams() }));

// The production case: #1097 is the newest order (first row), #1060 is 19 rows down, past the first page of 10.
const uuid = (n: number) => `00000000-0000-4000-8000-00000000${n}`;
const rows = Array.from({ length: 38 }, (_, i) => 1097 - i).map((n) => ({
  id: uuid(n), business_id: "tenant", status: "submitted", order_number: n, total_amount: 2200, currency: "ALL",
  created_at: `2026-12-${String(Math.max(1, 17 - Math.floor((1097 - n) / 3))).padStart(2, "0")}T10:00:00Z`, order_items: [],
}));

async function render(order: string) {
  m.from.mockImplementation((table: string) => {
    const filters: Record<string, string> = {};
    const result = () => ({ data: table === "orders" ? rows.filter((r) => !filters.id || r.id === filters.id) : [], error: null });
    const q = { select: () => q, eq: (k: string, v: string) => { filters[k] = v; return q; }, in: () => q, order: () => q, is: () => q,
      limit: async () => result(), maybeSingle: async () => ({ data: null, error: null }), then: (f: (v: unknown) => unknown) => Promise.resolve(result()).then(f) };
    return q;
  });
  const page = await OrdersPage({ params: Promise.resolve({ slug: "shop" }), searchParams: Promise.resolve({ order }) });
  const browser = Children.toArray((page.props as { children: ReactNode }).children)
    .find((child) => isValidElement(child) && child.type === RecordBrowser);
  if (!isValidElement(browser)) throw new Error("no record list");
  return renderToStaticMarkup(createElement(RecordBrowser, browser.props as Parameters<typeof RecordBrowser>[0]));
}

const dialog = (html: string) => html.slice(html.indexOf('role="dialog"'));

it("a link to #1060 opens #1060, not the newest order #1097", async () => {
  const html = dialog(await render(uuid(1060)));
  expect(html).toContain("#1060");
  expect(html).not.toContain("#1097");
});

it("a link to an order this list does not hold opens no order and says it was not found", async () => {
  const html = await render("00000000-0000-4000-8000-000000009999");
  expect(dialog(html)).toContain("Regjistrimi nuk u gjet");
  expect(dialog(html)).not.toMatch(/#10\d\d/);
});
