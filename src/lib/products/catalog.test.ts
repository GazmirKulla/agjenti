import { describe, it, expect } from "vitest";
import { catalogFilter, catalogStatus, otherPricesText, productMoney, productPriceText, type ProductRow } from "./catalog";
const product = (id: string, patch: Partial<ProductRow> = {}): ProductRow => ({
  id,
  name: "Puzzle",
  description: "Foto e personalizuar",
  sku: "PZ-1",
  image_url: null,
  source: "manual",
  external_id: null,
  price_amount: 20,
  currency: "EUR",
  is_active: true,
  created_at: "2026-10-01",
  ...patch,
});
describe("catalog organization", () => {
  it("a product is public, a draft or archived: no workflow decides it", () => {
    expect(catalogStatus(product("1"))).toBe("active");
    expect(catalogStatus(product("2", { is_active: false }))).toBe("draft");
    expect(catalogStatus(product("3", { is_active: false, business_workflow: null }))).toBe("draft");
    expect(catalogStatus(product("4", { archived_at: "2026-11-01" }))).toBe("archived");
  });
  it("combines search, import and status filters then sorts", () => {
    const rows = [
      product("1"),
      product("2", {
        name: "Bluzë",
        sku: "BLZ-2",
        price_amount: 10,
        is_active: false,
        source: "linked",
        created_at: "2026-10-03",
      }),
    ];
    expect(
      catalogFilter(rows, "blz", "draft", "name").map((p) => p.id),
    ).toEqual(["2"]);
    expect(
      catalogFilter(rows, "foto", "imports", "price").map((p) => p.id),
    ).toEqual(["2"]);
    expect(
      catalogFilter(rows, "", "all", "newest").map((p) => p.id),
    ).toEqual(["2", "1"]);
  });
});

describe("productMoney", () => {
  it("shows ranges per unit, a starting price and prices on request", () => {
    expect(productMoney(70000, "ALL", { mode: "range", max: 80000, unit: "m³" })).toBe("70\u00a0000–80\u00a0000 Lekë / m³");
    expect(productMoney(500, "EUR", { mode: "from" })).toBe("Nga 500 €");
    expect(productMoney(null, "ALL", { mode: "request" })).toBe("Sipas kërkesës");
    expect(productMoney(1800, "ALL")).toBe("1\u00a0800 Lekë");
    expect(productMoney(null, "ALL")).toBe("Pa çmim");
    expect(productMoney(12.5, "EUR")).toBe("12,50 €");
  });
});

describe("productPriceText", () => {
  const variant = (price_amount: number | null, other_prices: unknown, is_active = true) => ({ id: "v", options: {}, sku: null, price_amount, is_active, other_prices });
  const base = { price_amount: 2200, price_mode: "from", price_max: null, price_unit: null, currency: "ALL", other_prices: {} } as const;

  it("adds the business's own price in another currency, each the range of the active variants", () => {
    const text = productPriceText({ ...base, variants: [variant(4500, { EUR: 50 }), variant(2200, { EUR: 25 }), variant(1000, { EUR: 5 }, false)] });
    expect(text).toBe(`${productMoney(2200, "ALL", { mode: "range", max: 4500 })} · ${productMoney(25, "EUR", { mode: "range", max: 50 })}`);
  });

  it("shows one fixed price when every variant has the same one, and nothing for a product without others", () => {
    expect(otherPricesText({ ...base, variants: [variant(2200, { EUR: 25 }), variant(2200, { EUR: 25 })] })).toBe(productMoney(25, "EUR"));
    expect(otherPricesText({ ...base, variants: [variant(2200, {})] })).toBe("");
  });

  it("marks it 'from' when some variants have no price in that currency", () => {
    expect(otherPricesText({ ...base, variants: [variant(2200, { EUR: 25 }), variant(2700, {})] })).toBe(productMoney(25, "EUR", { mode: "from" }));
  });

  it("uses the product's own price for a product without variants", () => {
    expect(otherPricesText({ ...base, price_mode: "fixed", other_prices: { EUR: 14 }, variants: [] })).toBe(productMoney(14, "EUR"));
  });
});
