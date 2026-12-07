import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ fetch: vi.fn(), row: null as unknown, logs: [] as unknown[] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: m.row, error: null }),
    insert: async (row: unknown) => { m.logs.push(row); return { error: null }; } };
  return q;
} }) }));
vi.mock("@/lib/crypto/tokens", () => ({ decryptSecret: () => "business-secret", encryptSecret: (v: string) => `cipher:${v}` }));
import { amendExternalOrder, fetchExternalOrder, readExternalOrder, readWholeOrder } from "./zana";

const changeId = "30000000-0000-4000-8000-000000000001";
const changes = { customer: { address: "Rr. Panajot Pano" } };
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
beforeEach(() => {
  vi.clearAllMocks();
  m.logs = [];
  m.row = { orders_url: "https://shop.test/api/integrations/agjenti/orders", secret_ciphertext: "cipher:x", kind: "http" };
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(() => vi.unstubAllGlobals());

it("sends PATCH {orders_url}/{id} with the change id and only the changes", async () => {
  m.fetch.mockResolvedValue(answer(200, { ok: true, status: "pending", items: [] }));
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "accepted", view: { status: "pending", items: [] } });
  const [url, init] = m.fetch.mock.calls[0];
  expect(url).toBe("https://shop.test/api/integrations/agjenti/orders/ord_1");
  expect(init.method).toBe("PATCH");
  expect(init.headers["X-Agjenti-Change-Id"]).toBe(changeId);
  expect(init.headers.Authorization).toBe("Bearer business-secret");
  expect(JSON.parse(init.body)).toEqual({ version: 2, changes });
});

it("a refusal keeps the website's code; nothing changed", async () => {
  m.fetch.mockResolvedValue(answer(409, { ok: false, error: "not_editable" }));
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "rejected", code: "not_editable" });
  m.fetch.mockResolvedValue(answer(400, { ok: false, error: "invalid", field: "customer.phone" }));
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "rejected", code: "invalid", field: "customer.phone" });
});

it("a website without the route refuses (404/405)", async () => {
  m.fetch.mockResolvedValue(answer(404, null));
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "rejected", code: "change_unsupported" });
  m.fetch.mockResolvedValue(answer(405, null));
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "rejected", code: "change_unsupported" });
});

it.each([
  ["a timeout", () => m.fetch.mockRejectedValue(new Error("timeout"))],
  ["a server error", () => m.fetch.mockResolvedValue(answer(500, { ok: false, error: "db" }))],
  ["a 2xx without ok", () => m.fetch.mockResolvedValue(answer(200, { saved: true }))],
  ["too many requests", () => m.fetch.mockResolvedValue(answer(429, { ok: false, error: "slow_down" }))],
])("%s is uncertain, never a refusal", async (_, setup) => {
  setup();
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "uncertain" });
});

it("refuses without a safe https orders URL or a safe order id, without calling the website", async () => {
  m.row = { orders_url: "http://shop.test/orders", secret_ciphertext: null, kind: "http" };
  expect(await amendExternalOrder("b", "ord_1", changeId, changes)).toEqual({ status: "rejected", code: "integration_unavailable" });
  m.row = { orders_url: "https://shop.test/orders", secret_ciphertext: null, kind: "http" };
  expect(await amendExternalOrder("b", "../x", changeId, changes)).toEqual({ status: "rejected", code: "integration_unavailable" });
  expect(m.fetch).not.toHaveBeenCalled();
});

it("reads whether the website still allows a change", async () => {
  m.fetch.mockResolvedValue(answer(200, { ok: true, status: "in_production", editable: false, items: [] }));
  expect(await fetchExternalOrder("b", "ord_1")).toMatchObject({ status: "in_production", editable: false });
  m.fetch.mockResolvedValue(answer(200, { ok: true, status: "pending", editable: "yes", items: [] }));
  expect(await fetchExternalOrder("b", "ord_1")).not.toHaveProperty("editable");
});

it("calls an order gone only when the website answers that it has no such order", async () => {
  m.fetch.mockResolvedValue(answer(404, { ok: false, reason: "order_not_found", error: "order_not_found" }));
  expect(await readExternalOrder("b", "ord_1")).toEqual({ ok: false, gone: true });
  // A wrong address, a server error, no answer or another refusal proves nothing.
  for (const reply of [answer(404, null), answer(404, { reason: "route_missing" }), answer(500, { reason: "order_not_found" }), answer(401, { error: "Unauthorized" })]) {
    m.fetch.mockResolvedValueOnce(reply);
    expect(await readExternalOrder("b", "ord_1")).toEqual({ ok: false, gone: false });
  }
  m.fetch.mockRejectedValueOnce(new Error("timeout"));
  expect(await readExternalOrder("b", "ord_1")).toEqual({ ok: false, gone: false });
  m.fetch.mockResolvedValue(answer(200, { ok: true, status: "pending", items: [] }));
  expect(await readExternalOrder("b", "ord_1")).toEqual({ ok: true, view: { status: "pending", items: [] } });
});

it("takes the whole order only when every part of it is valid (contract 2.4)", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const good = { updatedAt: "2026-12-07T11:00:00Z", currency: "ALL", customer: { name: " Ana ", phone: "069", city: null, address: "Rr. 1" },
    note: "Pa kuti", lines: [{ productId: "p_1", variantId: "a4", productName: "Puzzle", variantName: "A4", quantity: 2, unitAmount: 1500 }], subtotal: 3000, discount: 0 };
  expect(readWholeOrder(good, now)).toEqual({ updatedAt: "2026-12-07T11:00:00.000Z", currency: "ALL",
    customer: { name: "Ana", phone: "069", city: null, address: "Rr. 1" }, note: "Pa kuti",
    lines: [{ productId: "p_1", variantId: "a4", productName: "Puzzle", variantName: "A4", quantity: 2, unitAmount: 1500 }], subtotal: 3000, discount: 0 });
  // An older website, a time from the future, an unknown currency or one bad item: nothing is taken.
  expect(readWholeOrder({ ...good, updatedAt: undefined }, now)).toBeNull();
  expect(readWholeOrder({ ...good, updatedAt: "2027-01-01T00:00:00Z" }, now)).toBeNull();
  expect(readWholeOrder({ ...good, currency: "USD" }, now)).toBeNull();
  for (const line of [{ quantity: 0 }, { quantity: 1.5 }, { quantity: 1, productId: "a b" }, { quantity: 1, unitAmount: -1 }])
    expect(readWholeOrder({ ...good, lines: [line] }, now)).toBeNull();
  expect(readWholeOrder({ ...good, lines: [] }, now)).toBeNull();
});
