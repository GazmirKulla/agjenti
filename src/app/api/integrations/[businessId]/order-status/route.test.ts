import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ secret: "website-secret-123" as string | null, record: vi.fn(async () => true), logs: [] as unknown[],
  confirm: vi.fn(), sync: vi.fn(async () => ({})), events: [] as unknown[][], later: [] as (() => Promise<unknown>)[], orders: [{ id: "o1" }] as unknown[] }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (work: () => Promise<unknown>) => { m.later.push(work); } }));
vi.mock("@/lib/orders/website-sync", () => ({ syncWebsiteOrderTracked: m.sync }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: async (...args: unknown[]) => { m.events.push(args); }, stepFailure: (_c: string, step: string) => `${step}:failed` }));
vi.mock("@/lib/integrations/zana", () => ({ loadBusinessApiSecret: async () => m.secret, STATUS_KEY: /^[A-Za-z0-9_-]{1,40}$/ }));
vi.mock("@/lib/orders/external-status", async (original) => ({
  ...(await original<typeof import("@/lib/orders/external-status")>()),
  recordExternalStatus: m.record,
  confirmExternalOrder: m.confirm,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const q: Record<string, unknown> = { insert: async (row: unknown) => { m.logs.push(row); return {}; } };
  q.select = () => q; q.eq = () => q; q.limit = async () => ({ data: m.orders, error: null });
  return q;
} }) }));

import { POST } from "./route";

const business = "11111111-1111-4111-8111-111111111111";
const call = (body: unknown, auth = "Bearer website-secret-123", id = business) =>
  POST(new Request("https://app.test/hook", { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ businessId: id }) });

beforeEach(() => {
  m.secret = "website-secret-123";
  m.record.mockClear();
  m.logs = [];
  m.events = [];
  m.later = [];
  m.orders = [{ id: "o1" }];
  m.confirm.mockReset();
});

it("keeps the status the business website sends for its order", async () => {
  const res = await call({ orderId: "ord_1", status: "shipped", statusLabel: "Postuar", changedAt: "2026-11-17T09:00:00Z" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, updated: true });
  expect(m.record).toHaveBeenCalledWith(expect.anything(), business, "ord_1", { status: "shipped", label: "Postuar", at: "2026-11-17T09:00:00.000Z" });
});

it("refuses a wrong or missing secret, a business without one, and an invalid payload", async () => {
  expect((await call({ orderId: "ord_1", status: "shipped" }, "Bearer wrong")).status).toBe(401);
  expect((await call({ orderId: "ord_1", status: "shipped" }, "")).status).toBe(401);
  m.secret = null;
  expect((await call({ orderId: "ord_1", status: "shipped" })).status).toBe(401);
  m.secret = "website-secret-123";
  expect((await call({ orderId: "ord 1", status: "shipped" })).status).toBe(400);
  expect((await call({ orderId: "ord_1", status: "" })).status).toBe(400);
  expect((await call({ orderId: "ord_1", status: "shipped" }, undefined, "not-a-business")).status).toBe(404);
  expect(m.record).not.toHaveBeenCalled();
});

it("answers a removal notice at once, then believes only its own read of the website", async () => {
  m.confirm.mockResolvedValueOnce({ ok: false, gone: true });
  const res = await call({ orderId: "ord_1", removed: true });
  expect(res.status).toBe(202);
  expect(m.confirm).not.toHaveBeenCalled();
  await m.later[0]();
  expect(m.confirm).toHaveBeenCalledWith(expect.anything(), business, "ord_1");
  expect(m.events).toEqual([["system.order_removed", "removed", { businessId: business, reason: undefined, ref: "ord_1" }]]);

  // The website still shows it, or did not answer: the order is not marked.
  for (const [answer, point] of [[{ ok: true, view: { items: [] } }, "still_on_website"], [{ ok: false, gone: false }, "unread"]] as const) {
    m.events = []; m.later = [];
    m.confirm.mockResolvedValueOnce(answer);
    await call({ orderId: "ord_1", removed: true });
    await m.later[0]();
    expect(m.events[0][1]).toBe(point);
  }

  // An order Agjenti does not have for this business: the website is not read.
  m.events = []; m.later = []; m.orders = []; m.confirm.mockClear();
  await call({ orderId: "ord_2", removed: true });
  await m.later[0]();
  expect(m.confirm).not.toHaveBeenCalled();
  expect(m.events[0][1]).toBe("unknown_order");
  expect((await call({ orderId: "ord_1", removed: true }, "Bearer wrong")).status).toBe(401);
});

it("answers a change notice at once, then reads the order and keeps what it reads", async () => {
  const res = await call({ orderId: "ord_1", changed: true });
  expect(res.status).toBe(202);
  expect(m.sync).not.toHaveBeenCalled();
  await m.later[0]();
  expect(m.sync).toHaveBeenCalledWith(expect.anything(), business, "ord_1", true);
  expect((await call({ orderId: "ord 1", changed: true })).status).toBe(400);
  expect((await call({ orderId: "ord_1", changed: true }, "Bearer wrong")).status).toBe(401);
});
