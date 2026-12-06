import { expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { RecordBrowser } from "@/components/dashboard/record-browser";
import OrdersPage from "./page";

const m = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => m }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({id:"owner"}), requireBusinessAccess: async () => ({business:{id:"tenant",name:"Shop"}}) }));
vi.mock("@/lib/dashboard/modules/permissions", () => ({requireEnabledModule: vi.fn()}));
vi.mock("@/lib/products/stock-history", () => ({loadOrderStockMovements: async () => new Map()}));
vi.mock("@/lib/couriers/accounts", () => ({readCourierAccounts: async () => [], COURIER_NAMES: {elite_post: "Elite Post", express24: "Express 24"}}));
vi.mock("@/lib/couriers/shipments", () => ({readShipments: async () => new Map()}));

it("opens a linked stalled order outside the recent list and scopes the lookup to the current tenant", async () => {
  const id = "00000000-0000-4000-8000-000000000123";
  const lookups: Record<string,string>[] = [];
  m.from.mockImplementation((table: string) => {
    const filters: Record<string,string> = {};
    const base = {id, business_id:"tenant",status:"submitted",order_number:123,total_amount:2,currency:"ALL",created_at:"2026-10-01T10:00:00Z",order_items:[]};
    if (table === "orders") lookups.push(filters);
    const q = { select: () => q, eq: (key:string,value:string) => { filters[key]=value; return q; }, order: () => q,
      limit: async () => ({data:filters.id===id?[base]:[],error:null}), maybeSingle: async () => ({data:null,error:null}) };
    return q;
  });
  const page = await OrdersPage({params: Promise.resolve({slug:"shop"}), searchParams:Promise.resolve({order:id})});
  const children = Children.toArray((page.props as {children:ReactNode}).children);
  const browser = children.find(child => isValidElement(child) && child.type === RecordBrowser);
  expect(isValidElement<{records:{id:string}[]}>(browser) && browser.props.records.map(r => r.id)).toEqual([id]);
  expect(lookups).toContainEqual({business_id:"tenant",id});
});
