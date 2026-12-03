import { beforeEach, describe, expect, it, vi } from "vitest";

// The quote body of contract 2.1: the website's own ids for the products, method and payment.
const rows = vi.fn(), quoteExternalOrder = vi.fn();
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const chain = { select: () => chain, eq: () => chain, in: () => rows() };
  return chain;
} }) }));
vi.mock("@/lib/integrations/zana", () => ({ quoteExternalOrder: (...args: unknown[]) => quoteExternalOrder(...args) }));
const { quoteWebsiteFulfillment, websiteQuoteBody } = await import("./website-quote");

const request = { methodId: "courier-al", kind: "courier", label: "Korrier", paymentId: "cod", fields: { city: "Durrës" }, currency: "ALL",
  lines: [{ productId: "p1", quantity: 2, unitAmount: 1500 }, { productId: "p2", quantity: 1, unitAmount: 999.5 }] };

describe("asking the website for the delivery fee", () => {
  beforeEach(() => { rows.mockReset(); quoteExternalOrder.mockReset(); });
  it("sends the website's product ids with quantity and price, its method and its payment", async () => {
    rows.mockResolvedValue({ data: [{ id: "p1", external_id: "poster-a3" }, { id: "p2", external_id: "mug" }], error: null });
    expect(await websiteQuoteBody("b", request)).toEqual({ version: 2, currency: "ALL", expectedTotal: 3999.5,
      items: [{ productId: "poster-a3", quantity: 2, unitAmount: 1500 }, { productId: "mug", quantity: 1, unitAmount: 999.5 }],
      fulfillment: { methodId: "courier-al", kind: "courier", label: "Korrier", fields: { city: "Durrës" } }, payment: { methodId: "cod" } });
  });
  it("asks nothing when an item is not one of the website's products", async () => {
    rows.mockResolvedValue({ data: [{ id: "p1", external_id: "poster-a3" }, { id: "p2", external_id: null }], error: null });
    expect(await quoteWebsiteFulfillment("b", request)).toBeNull();
    expect(quoteExternalOrder).not.toHaveBeenCalled();
  });
  it("returns only a fee the website gave", async () => {
    rows.mockResolvedValue({ data: [{ id: "p1", external_id: "poster-a3" }, { id: "p2", external_id: "mug" }], error: null });
    quoteExternalOrder.mockResolvedValueOnce({ ok: true, shipping: 300 }).mockResolvedValueOnce({ ok: false, code: "timeout" });
    expect(await quoteWebsiteFulfillment("b", request)).toBe(300);
    expect(await quoteWebsiteFulfillment("b", request)).toBeNull();
  });
});
