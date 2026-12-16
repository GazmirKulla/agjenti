import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";

// The staff's order from a conversation gets its delivery by the Agent's rules: the customer's place from the list
// (its country included) for a fee by destination, the website's own fee for a website method, never a guessed fee.
const m = vi.hoisted(() => ({ config: null as unknown, line: { product_id: "p1", quantity: 2, unit_amount: 1500, line_total: 3000, currency: "ALL" } as Record<string, unknown> | null,
  website: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: async () => ({ data: m.line, error: m.line ? null : { message: "product_unavailable" } }) }) }));
vi.mock("@/lib/fulfillment/config", async original => ({ ...await original<object>(), readOfferedFulfillment: async () => ({ config: m.config, website: null }) }));
vi.mock("@/lib/fulfillment/website-quote", () => ({ quoteWebsiteFulfillment: m.website }));
import { quoteManualDelivery, readManualDelivery } from "./manual-fulfillment";
import { placesNamed } from "@/lib/places";

const courier = "bbbbbbbb-0000-4000-8000-000000000001", web = "bbbbbbbb-0000-4000-8000-000000000002";
const local = "cccccccc-0000-4000-8000-000000000001", domestic = "cccccccc-0000-4000-8000-000000000002";
const config: FulfillmentConfig = {
  origin: placesNamed("Tiranë")[0].id,
  payments: [],
  methods: [
    { id: courier, kind: "courier", label: "Postë Elite", isActive: true, feeMode: "location", flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [{ key: "city", required: true }, { key: "address", required: true }],
      zones: [{ id: local, label: "Brenda qytetit", fee: 200, eta: null, isFallback: false, area: "local" },
        { id: domestic, label: "Qytete të tjera", fee: 400, eta: null, isFallback: false, area: "domestic" }], paymentIds: [] },
    { id: web, kind: "courier", label: "Dërgesë me postë", isActive: true, feeMode: "external", flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [{ key: "city", required: true }, { key: "address", required: true }, { key: "country", required: false }], zones: [], paymentIds: [], externalId: "courier" },
  ],
};
const input = (extra: Record<string, unknown> = {}) => ({ businessId: "b", conversationId: "c", currency: null, zoneId: null, paymentId: null,
  lines: [{ productId: "p1", variantId: null, quantity: 2, selection: null }], methodId: courier, fields: { city: "Kashar", address: "Rr. 1" }, ...extra });

beforeEach(() => { m.config = config; m.line = { product_id: "p1", quantity: 2, unit_amount: 1500, line_total: 3000, currency: "ALL" }; m.website.mockReset(); });

describe("delivery of the staff's order", () => {
  it("lists the methods with their details' labels", async () => {
    expect((await readManualDelivery("b")).map(x => [x.label, x.fields.map(f => f.label)])).toEqual([
      ["Postë Elite", ["Qyteti", "Adresa"]], ["Dërgesë me postë", ["Qyteti", "Adresa", "Shteti"]]]);
  });
  it("finds the customer's place, its zone and fee, and keeps the place with its country", async () => {
    const quote = await quoteManualDelivery(input());
    expect(quote).toMatchObject({ ok: true, fee: 200, itemsTotal: 3000, city: "Kashar, Tiranë" });
    expect(quote.ok && quote.fulfillment).toMatchObject({ methodId: courier, zoneId: local, fee: 200, place: { country: "AL" } });
  });
  it("gives no fee for a country the method does not deliver to", async () => {
    const quote = await quoteManualDelivery(input({ fields: { city: "Prishtinë", address: "Rr. 1" } }));
    expect(quote).toMatchObject({ ok: false });
    expect(!quote.ok && quote.error).toContain("Prishtinë, Kosovë");
  });
  it("asks for the address the method requires and for a city the list knows", async () => {
    expect(await quoteManualDelivery(input({ fields: { city: "Kashar" } }))).toEqual({ ok: false, error: "Plotëso: Adresa." });
    expect(await quoteManualDelivery(input({ fields: { city: "Qytet që nuk ekziston", address: "Rr. 1" } }))).toMatchObject({ ok: false });
  });
  it("takes the website's own fee for the items as priced, and no fee when the website gives none", async () => {
    m.website.mockResolvedValueOnce(500);
    const quote = await quoteManualDelivery(input({ methodId: web, fields: { city: "Prishtinë", address: "Rr. 1", country: "Kosovë" } }));
    expect(quote).toMatchObject({ ok: true, fee: 500 });
    expect(m.website).toHaveBeenCalledWith("b", expect.objectContaining({ methodId: "courier", fields: { city: "Prishtinë", address: "Rr. 1", country: "Kosovë" },
      lines: [{ productId: "p1", quantity: 2, unitAmount: 1500 }] }));
    m.website.mockResolvedValueOnce(null);
    expect(await quoteManualDelivery(input({ methodId: web }))).toMatchObject({ ok: false });
  });
  it("refuses a method that is no longer active", async () => {
    expect(await quoteManualDelivery(input({ methodId: "bbbbbbbb-0000-4000-8000-000000000009" }))).toMatchObject({ ok: false });
  });
});
