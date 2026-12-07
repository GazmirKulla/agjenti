import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  owner: true, reads: {} as Record<string, unknown>, deleted: [] as string[], deleteError: null as null | { code: string },
}));
vi.mock("@/lib/team/service", () => ({ isOwner: () => Promise.resolve(m.owner) }));
const site = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/lib/orders/external-status", () => ({ confirmExternalOrder: site.confirm }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: string[] = [];
  let removing = false;
  const q: Record<string, unknown> = {};
  q.select = () => q; q.limit = () => q; q.is = (column: string, value: unknown) => { filters.push(`${column} is ${value}`); return q; };
  q.eq = (column: string, value: string) => { filters.push(`${column}=${value}`); return q; };
  q.delete = () => { removing = true; return q; };
  q.maybeSingle = () => Promise.resolve({ data: m.reads[table] ?? null, error: null });
  q.then = (resolve: (v: unknown) => unknown) => {
    if (removing) { if (!m.deleteError) m.deleted.push(`${table}:${filters.join("&")}`); return Promise.resolve({ data: m.deleteError ? null : [{ id: "x" }], error: m.deleteError }).then(resolve); }
    return Promise.resolve({ data: m.reads[table] ?? [], error: null }).then(resolve);
  };
  return q;
} }) }));
import { removeOrder } from "./remove";

const businessId = "53f4a562-15a9-41db-8d20-d73c6da946af", orderId = "e2d6dd69-ca41-4a26-ba45-4df308d3fb04", userId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { m.owner = true; m.reads = { orders: { id: orderId } }; m.deleted = []; m.deleteError = null; });

it("deletes an order of this business for its owner", async () => {
  expect(await removeOrder({ businessId, userId, orderId })).toEqual({ ok: true });
  expect(m.deleted).toEqual([`orders:business_id=${businessId}&id=${orderId}`]);
});

it("keeps the order for staff who are not the owner, and for an order that is not this business's", async () => {
  m.owner = false;
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 403 });
  m.owner = true; m.reads = {};
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 404 });
  expect(await removeOrder({ businessId, userId, orderId: "1 or 1=1" })).toMatchObject({ ok: false, status: 404 });
  expect(m.deleted).toEqual([]);
});

it("keeps an order the business website has or may have, or with an Elite Post parcel", async () => {
  for (const sent of [{ status: "accepted", external_order_id: "W-1" }, { status: "pending_reconciliation", external_order_id: null },
    { status: "local_only", external_order_id: null }, { status: "rejected", external_order_id: "W-2" }]) {
    m.reads.order_submissions = [{ status: "rejected", external_order_id: null }, sent];
    expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 409 });
  }
  m.reads.order_submissions = []; m.reads.order_shipments = [{ order_id: orderId }];
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 409 });
  expect(m.deleted).toEqual([]);
});

it("deletes an order the website refused every time, with its refused sendings", async () => {
  m.reads.order_submissions = [{ status: "rejected", external_order_id: null }, { status: "rejected", external_order_id: null }];
  expect(await removeOrder({ businessId, userId, orderId })).toEqual({ ok: true });
  expect(m.deleted).toEqual([
    `order_submissions:business_id=${businessId}&order_id=${orderId}&status=rejected&external_order_id is null`,
    `orders:business_id=${businessId}&id=${orderId}`,
  ]);
});

it("reports a submission that appeared meanwhile, refused by the database, as not deleted", async () => {
  m.deleteError = { code: "23503" };
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 409 });
});

it("deletes an order deleted on the website, with its sendings, only while the website still answers it has none", async () => {
  const removed = { id: orderId, external_system: "external", external_order_id: "ord_9", external_removed_at: "2026-12-07T10:00:00Z" };
  m.reads = { orders: removed, order_submissions: [{ status: "accepted", external_order_id: "ord_9" }] };
  site.confirm.mockResolvedValueOnce({ ok: false, gone: true });
  expect(await removeOrder({ businessId, userId, orderId })).toEqual({ ok: true });
  expect(site.confirm).toHaveBeenCalledWith(expect.anything(), businessId, "ord_9");
  expect(m.deleted).toEqual([`order_submissions:business_id=${businessId}&order_id=${orderId}`, `orders:business_id=${businessId}&id=${orderId}`]);

  m.deleted = [];
  site.confirm.mockResolvedValueOnce({ ok: true, view: { status: "pending", items: [] } });
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 409 });
  site.confirm.mockResolvedValueOnce({ ok: false, gone: false });
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 503 });
  expect(m.deleted).toEqual([]);

  // Without the mark the website's order is kept as before, and the website is not read.
  site.confirm.mockClear();
  m.reads = { orders: { ...removed, external_removed_at: null }, order_submissions: [{ status: "accepted", external_order_id: "ord_9" }] };
  expect(await removeOrder({ businessId, userId, orderId })).toMatchObject({ ok: false, status: 409 });
  expect(site.confirm).not.toHaveBeenCalled();
});
