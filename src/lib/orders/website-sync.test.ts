import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ order: null as unknown, products: [] as unknown[], variants: [] as unknown[], rpc: vi.fn() }));
const site = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/lib/orders/external-status", () => ({ confirmExternalOrder: site.confirm }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: vi.fn(async () => undefined), stepFailure: () => "apply:failed" }));
import type { ExternalWholeOrder } from "@/lib/integrations/zana";
import { applyWebsiteOrder, syncAllWebsiteOrders, websiteOrderChanges } from "./website-sync";

const order = (over: Record<string, unknown> = {}) => ({
  id: "o1", updated_at: "2026-12-07T09:00:00.000Z", currency: "ALL", total_amount: "2200", items_amount: null, discount_amount: null,
  external_updated_at: null, external_removed_at: null, customer: { name: "Ana", phone: null, city: "Tiranë", address: "Rr. Kavajës" },
  note: "Pa kuti", order_items: [{ product_id: "p1", variant_id: "v1", quantity: "1", unit_amount: "2200", options: { format: "A4", theme: "McQueen" }, position: 1, products: { name: "Puzzle" } }],
  ...over,
});
const whole = (over: Partial<ExternalWholeOrder> = {}): ExternalWholeOrder => ({
  updatedAt: "2026-12-07T10:00:00.000Z", currency: "ALL", customer: { name: "Ana", phone: null, city: "Tiranë", address: "Rr. Kavajës" },
  note: "Pa kuti", lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 1, unitAmount: 2200 }], ...over,
});
const ids = { products: new Map([["ext-p1", { id: "p1", name: "Puzzle" }]]), variants: new Map([["p1:ext-v1", "v1"]]) };

it("finds nothing to change when the website holds the same order", () => {
  expect(websiteOrderChanges(order(), whole(), 2200, ids).changes).toEqual({});
});

it("keeps the website's delivery, note, quantity, prices and total, with the values before", () => {
  const { changes, before } = websiteOrderChanges(order(), whole({
    customer: { name: "Ana", phone: "+355691234567", city: "Durrës", address: "Rr. Kavajës" }, note: null,
    lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 2, unitAmount: 2200 }],
    subtotal: 4400, discount: 400,
  }), 4000, ids);
  expect(changes).toEqual({
    customer: { phone: "+355691234567", city: "Durrës" }, note: null,
    // The line stays the same product and variant: it keeps its own choices.
    lines: [{ product_id: "p1", product_name: "Puzzle", variant_id: "v1", variant: "A4", quantity: 2, unit: 2200, line_total: 4400, options: { format: "A4", theme: "McQueen" } }],
    total: 4000, itemsAmount: 4400, discount: 400,
  });
  expect(before).toMatchObject({ customer: { phone: null, city: "Tiranë" }, note: "Pa kuti", total: 2200,
    lines: [{ product_id: "p1", product_name: "Puzzle", quantity: 1, unit: 2200 }] });
});

it("keeps the delivery country the website gives, and the order's own when it gives none", () => {
  expect(websiteOrderChanges(order(), whole({ customer: { name: "Ana", phone: null, city: "Tiranë", address: "Rr. Kavajës", country: "AL" } }), 2200, ids).changes)
    .toEqual({ customer: { country: "AL" } });
  const kosovo = order({ customer: { name: "Ana", phone: null, city: "Tiranë", address: "Rr. Kavajës", country: "AL" } });
  expect(websiteOrderChanges(kosovo, whole({ customer: { name: "Ana", phone: null, city: "Prishtinë", address: "Rr. Kavajës", country: "XK" } }), 2200, ids).changes)
    .toEqual({ customer: { city: "Prishtinë", country: "XK" } });
  expect(websiteOrderChanges(kosovo, whole(), 2200, ids).changes).toEqual({});
});

it("keeps its own unit price when the website gives none, and an item for a product Agjenti lacks by its name", () => {
  const euro = websiteOrderChanges(order({ currency: "EUR", unit: undefined, order_items: [{ ...order().order_items[0], unit_amount: "25" }], total_amount: "25" }),
    whole({ currency: "EUR", lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 1 }] }), 25, ids);
  expect(euro.changes).toEqual({});

  const added = websiteOrderChanges(order(), whole({ lines: [
    { productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 1, unitAmount: 2200 },
    { productId: null, variantId: "std", productName: "Filxhan", variantName: "Standard", quantity: 1, unitAmount: 1200 },
  ] }), 3400, ids);
  expect((added.changes.lines as unknown[])[1]).toEqual({ product_id: null, product_name: "Filxhan", variant_id: null, variant: "Standard",
    quantity: 1, unit: 1200, line_total: 1200, options: { format: "Standard", website_product: "Filxhan" } });
  expect(added.changes.total).toBe(3400);
});

// Production, 2026-12-07 (P0, audit §19.19): an order priced in Agjenti at 2200 ALL was priced by the website at 25 EUR;
// the line kept 2200, later read as 2200 EUR. A price in the old currency is never kept under the new one.
it("a change of currency drops every line price the website does not give in the new one, and records the amounts before", () => {
  const ordered = order({ items_amount: "2200", fulfillment_fee: "300", total_amount: "2500" });
  const switched = websiteOrderChanges(ordered, whole({ currency: "EUR", lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 1 }] }), 25, ids);
  expect(switched.changes).toEqual({ currency: "EUR", total: 25,
    lines: [{ product_id: "p1", product_name: "Puzzle", variant_id: "v1", variant: "A4", quantity: 1, unit: null, line_total: null, options: { format: "A4", theme: "McQueen" } }] });
  expect(switched.before).toMatchObject({ currency: "ALL", total: 2500, itemsAmount: 2200, fee: 300, discount: null, lines: [{ unit: 2200 }] });

  // The website's own price in the new currency is kept; quantities are never lost.
  const euro = websiteOrderChanges(ordered, whole({ currency: "EUR", subtotal: 60,
    lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 3, unitAmount: 20 }] }), 63, ids);
  expect(euro.changes).toMatchObject({ currency: "EUR", total: 63, itemsAmount: 60, lines: [{ unit: 20, quantity: 3, line_total: 60 }] });

  // Same currency: a price the website does not give is still kept, and no line is rewritten.
  expect(websiteOrderChanges(order(), whole({ lines: [{ productId: "ext-p1", variantId: "ext-v1", productName: "Puzzle", variantName: "A4", quantity: 1 }] }), 2200, ids).changes).toEqual({});
});

function db() {
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in"]) q[name] = () => q;
    q.maybeSingle = async () => ({ data: m.order, error: null });
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === "products" ? m.products : m.variants, error: null }).then(resolve);
    return q;
  };
  return { from, rpc: m.rpc } as never;
}
beforeEach(() => {
  m.order = order(); m.products = [{ id: "p1", name: "Puzzle", external_id: "ext-p1" }]; m.variants = [{ id: "v1", product_id: "p1", external_id: "ext-v1" }];
  m.rpc.mockReset(); m.rpc.mockResolvedValue({ data: "synced", error: null });
});

it("writes the difference in one step, guarded by the order as read and the website's time", async () => {
  expect(await applyWebsiteOrder(db(), "biz", "ord_1", { whole: whole({ note: "Me kuti" }), total: 2200 })).toBe("synced");
  expect(m.rpc).toHaveBeenCalledWith("apply_website_order", expect.objectContaining({ p_business: "biz", p_order: "o1",
    p_seen: "2026-12-07T09:00:00.000Z", p_version: "2026-12-07T10:00:00.000Z", p_changes: { note: "Me kuti" } }));
});

it("changes nothing for an older read, an older website or a removed order", async () => {
  m.order = order({ external_updated_at: "2026-12-07T10:00:00.000Z" });
  expect(await applyWebsiteOrder(db(), "biz", "ord_1", { whole: whole(), total: 2200 })).toBe("stale");
  expect(await applyWebsiteOrder(db(), "biz", "ord_1", { total: 2200 })).toBe("not_offered");
  m.order = order({ external_removed_at: "2026-12-07T08:00:00.000Z" });
  expect(await applyWebsiteOrder(db(), "biz", "ord_1", { whole: whole(), total: 2200 })).toBe("unknown_order");
  expect(m.rpc).not.toHaveBeenCalled();
});

it("Sinkronizo reads this business's website orders not deleted there, and counts how each ended", async () => {
  const filters: unknown[][] = [];
  const list = { data: [{ external_order_id: "a" }, { external_order_id: "b" }, { external_order_id: "c" }, { external_order_id: "d" }], error: null };
  const q: Record<string, unknown> = {};
  for (const name of ["select", "eq", "not", "is", "gte", "order"]) q[name] = (...args: unknown[]) => (filters.push([name, ...args]), q);
  q.limit = async () => list;
  const db = { from: () => q } as never;
  const answers: Record<string, unknown> = { a: { ok: false, gone: true }, b: { ok: false, gone: false },
    c: { ok: true, view: { status: "pending", items: [] } }, d: Promise.reject(new Error("boom")) };
  site.confirm.mockImplementation(async (_db: unknown, _b: string, id: string) => answers[id]);
  expect(await syncAllWebsiteOrders(db, "biz", { concurrency: 2 })).toEqual({ checked: 4, synced: 0, removed: 1, unchanged: 1, unread: 1, failed: 1, left: 0 });
  expect(filters).toContainEqual(["eq", "business_id", "biz"]);
  expect(filters).toContainEqual(["is", "external_removed_at", null]);

  // Out of time: the rest are left for the next press.
  expect(await syncAllWebsiteOrders(db, "biz", { budgetMs: -1 })).toMatchObject({ checked: 0, left: 4 });
});
