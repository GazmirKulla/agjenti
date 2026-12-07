import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({ from: mocks.from }),
}));
vi.mock("@/lib/crypto/tokens", () => ({
  decryptSecret: (value: string) => {
    if (value === "cipher:business-secret") return "business-secret";
    throw new Error("bad cipher");
  },
  encryptSecret: (value: string) => `cipher:${value}`,
}));
import {
  fetchLinkedCatalog,
  probeLinkedCatalog,
  submitExternalOrder,
} from "./zana";
beforeEach(() => {
  vi.resetAllMocks();
  const query = {
    eq: mocks.eq,
    select: mocks.select,
    maybeSingle: mocks.maybeSingle,
  };
  mocks.from.mockReturnValue(query);
  mocks.eq.mockReturnValue(query);
  mocks.select.mockReturnValue(query);
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
function configure(url: string | null, secretCiphertext: string | null = null) {
  mocks.maybeSingle.mockResolvedValue({
    data: {
      catalog_url: url,
      orders_url: null,
      secret_ciphertext: secretCiphertext,
      kind: "http",
    },
    error: null,
  });
}
describe("linked catalog", () => {
  it("rejects relative catalog URLs", async () => {
    configure("/api/integrations/agjenti/catalog");
    await expect(fetchLinkedCatalog("business-a")).rejects.toThrow(
      "URL-ja e katalogut",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("returns empty when no catalog URL is configured", async () => {
    configure(null);
    expect(await fetchLinkedCatalog("business-a")).toEqual([]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("uses the stored business secret with the absolute catalog URL", async () => {
    configure(
      "https://catalog.example.test/products",
      "cipher:business-secret",
    );
    mocks.fetch.mockResolvedValue(Response.json({ products: [] }));
    expect(await fetchLinkedCatalog("business-a")).toEqual([]);
    expect(mocks.eq).toHaveBeenCalledWith("kind", "http");
    expect(mocks.fetch).toHaveBeenCalledWith(
      "https://catalog.example.test/products",
      expect.objectContaining({
        headers: { Authorization: "Bearer business-secret" },
      }),
    );
  });
  it("reports network failures without exposing endpoint details", async () => {
    configure(
      "https://catalog.example.test/products",
      "cipher:business-secret",
    );
    mocks.fetch.mockRejectedValue(new Error("private network details"));
    await expect(fetchLinkedCatalog("business-a")).rejects.toThrow(
      "nuk përgjigjet",
    );
  });
  it("rejects malformed upstream responses", async () => {
    configure(
      "https://catalog.example.test/products",
      "cipher:business-secret",
    );
    mocks.fetch.mockResolvedValue(Response.json({ invalid: true }));
    await expect(fetchLinkedCatalog("business-a")).rejects.toThrow(
      "formatin e pritur",
    );
  });
});

describe("catalog probe", () => {
  it("prefers the form API secret override", async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        catalog_url: null,
        orders_url: null,
        secret_ciphertext: null,
        kind: "http",
      },
      error: null,
    });
    mocks.fetch.mockResolvedValue(
      Response.json({
        products: [
          {
            id: "p1",
            name: "Puzzle A4",
            productType: "puzzle",
            price: 2500,
            currency: "ALL",
            formats: [{ id: "f1", name: "A4", price: 2500 }],
            colors: [{ id: "black", name: "E zezë" }],
          },
        ],
        productTypes: [{ id: "puzzle" }],
        formats: [{ id: "f1" }],
      }),
    );
    const result = await probeLinkedCatalog({
      businessId: "business-a",
      catalogUrl: "https://zana.example.test/api/integrations/agjenti/catalog",
      ordersUrl: "https://zana.example.test/api/integrations/agjenti/orders",
      apiSecret: "form-secret",
    });
    expect(result.ok).toBe(true);
    expect(result.productCount).toBe(1);
    expect(result.authSent).toBe(true);
    expect(mocks.fetch).toHaveBeenCalledWith(
      "https://zana.example.test/api/integrations/agjenti/catalog",
      expect.objectContaining({
        headers: { Authorization: "Bearer form-secret" },
      }),
    );
  });
});

describe("W4 external order delivery evidence", () => {
  const send = () => submitExternalOrder({ businessId: "business", attemptId: "stable-attempt", payload: { channel: "whatsapp", currency: "EUR" } });
  beforeEach(() => {
    mocks.maybeSingle.mockResolvedValue({ data: { orders_url: "https://provider.example.test/orders", secret_ciphertext: "cipher:business-secret" }, error: null });
  });
  it("reports accepted only from an explicit provider response and sends correlation, not a false idempotency promise", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: true, orderId: "provider-id" }));
    expect(await send()).toMatchObject({ ok: true, status: "accepted", orderId: "provider-id" });
    expect(mocks.fetch).toHaveBeenCalledWith("https://provider.example.test/orders", expect.objectContaining({ method: "POST", redirect: "manual",
      headers: { "Content-Type": "application/json", Authorization: "Bearer business-secret", "X-Agjenti-Submission-Id": "stable-attempt" } }));
  });
  it("does not retry if the provider accepted then the connection timed out", async () => {
    let accepted = 0;
    mocks.fetch.mockImplementation(async () => { accepted++; throw new Error("timeout after commit"); });
    expect(await send()).toMatchObject({ ok: false, status: "pending_reconciliation" });
    expect(accepted).toBe(1); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("treats a definitive 422 rejection separately and does not expose provider details", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, error: "private endpoint secret" }, { status: 422 }));
    const result = await send();
    expect(result).toMatchObject({ ok: false, status: "rejected" }); expect(result.error).not.toContain("private");
  });
  it("keeps the field the website named with its code", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, reason: "missing_field", error: "missing_field", field: "character" }, { status: 422 }));
    expect(await send()).toMatchObject({ status: "rejected", code: "missing_field", field: "character" });
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, error: "missing_field", field: "a b; drop" }, { status: 422 }));
    const odd = await send();
    expect(odd).toMatchObject({ status: "rejected", code: "missing_field" }); expect(odd.field).toBeUndefined();
  });
  it("keeps the item, a customer field and, on success, the website's total and shipping", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, reason: "missing_field", field: "customer.address" }, { status: 400 }));
    expect(await send()).toMatchObject({ status: "rejected", code: "missing_field", field: "customer.address" });
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, reason: "missing_field", field: "photo", item: 2 }, { status: 400 }));
    expect(await send()).toMatchObject({ status: "rejected", field: "photo", item: 2 });
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, reason: "missing_field", field: "photo", item: 0 }, { status: 400 }));
    expect((await send()).item).toBeUndefined();
    mocks.fetch.mockResolvedValue(Response.json({ ok: true, orderId: "ord_1", orderNumber: 558, total: 2900, shipping: 200 }));
    expect(await send()).toMatchObject({ status: "accepted", orderId: "ord_1", orderNumber: 558, total: 2900, shipping: 200 });
    // Not a whole number from 1: no website number.
    for (const orderNumber of [0, -3, 5.5, "558"]) {
      mocks.fetch.mockResolvedValueOnce(Response.json({ ok: true, orderId: "ord_1", orderNumber }));
      expect(await send()).not.toHaveProperty("orderNumber");
    }
    mocks.fetch.mockResolvedValue(Response.json({ ok: true, orderId: "ord_1", total: "2900" }));
    expect((await send()).total).toBeUndefined();
  });
  it("takes a 409 discount_rejected (contract 2.2) as a refusal before anything was created", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, error: "discount_rejected", field: "discount" }, { status: 409 }));
    expect(await send()).toMatchObject({ ok: false, status: "rejected", code: "discount_rejected", field: "discount" });
    // Any other 409 may come after the website saved the order.
    mocks.fetch.mockResolvedValue(Response.json({ ok: false, error: "conflict" }, { status: 409 }));
    expect(await send()).toMatchObject({ status: "pending_reconciliation" });
  });
  it.each([408,409,429,500,503])("does not treat HTTP %s as proof of non-delivery", async status => {
    mocks.fetch.mockResolvedValue(Response.json({ ok: false }, { status }));
    expect(await send()).toMatchObject({ ok: false, status: "pending_reconciliation" });
  });
  it.each([null, {}, { ok: "true" }])("does not accept malformed success evidence %j", async json => {
    mocks.fetch.mockResolvedValue(Response.json(json));
    expect(await send()).toMatchObject({ ok: false, status: "pending_reconciliation" });
  });
  it("distinguishes absent integration from an unreadable integration", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await send()).toMatchObject({ ok: true, status: "local_only" });
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: "database down" } });
    expect(await send()).toMatchObject({ ok: false, status: "pending_reconciliation" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each(["url", "secret"])("blocks invalid %s configuration without reporting local-only success", async cause => {
    mocks.maybeSingle.mockResolvedValue({ data: { orders_url: cause === "url" ? "/relative" : "https://provider.example.test/orders", secret_ciphertext: cause === "secret" ? "unreadable" : null } });
    expect(await send()).toMatchObject({ ok: false, status: "pending_reconciliation" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
