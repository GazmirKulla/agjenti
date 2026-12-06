import { describe, expect, it } from "vitest";
import { compileVisualProcesses } from "./visual-definition";
import { composeOrderForProduct, offeredCurrencies, orderCurrencyField, pricedLine, type ProductPricing } from "./order-context";
import { addonPriceIn, productCurrencies, readOtherPrices, unitPriceIn } from "@/lib/currency/other-prices";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import type { ProductVariant } from "@/lib/products/variants";
import type { LinkedSpec } from "@/lib/integrations/linked-catalog";

// A shop selling in lek, with its own euro prices for some items (no conversion anywhere).
const pricing: ProductPricing = { currency: "ALL", basePrice: null, otherPrices: {} };
const variants: ProductVariant[] = [
  { external_id: "a4", options: { format: "A4" }, sku: null, price_amount: 2200, is_active: true, other_prices: { EUR: 25 } },
  { external_id: "a3", options: { format: "A3" }, sku: null, price_amount: 2700, is_active: true, other_prices: { EUR: 30 } },
  { external_id: "a2", options: { format: "A2" }, sku: null, price_amount: 3500, is_active: true },
];
const spec: LinkedSpec = { version: 2, options: [{ key: "format", label: "Formati", required: true, affectsPrice: true, values: [] }], fields: [],
  addons: [{ id: "tray", name: "Bazë", price: 400, prices: { EUR: 4 } }, { id: "wrap", name: "Letër", price: 100 }] };

describe("prices in other currencies", () => {
  it("reads only valid codes and amounts, never the product's own currency", () => {
    expect(readOtherPrices({ EUR: 25.456, ALL: 1, usd: 3, GBP: -1, CHF: "4" }, "ALL")).toEqual({ EUR: 25.46 });
    expect(readOtherPrices(null)).toEqual({});
  });

  it("prices an item in another currency only from the business's own numbers", () => {
    const mug = { currency: "ALL", basePrice: 900, otherPrices: { EUR: 9 } };
    expect(unitPriceIn(mug, undefined, "EUR")).toBe(9);
    expect(unitPriceIn(mug, undefined, "USD")).toBeNull();
    // A variant priced apart in lek is not priced by the product's euro; one without its own price takes it.
    expect(unitPriceIn(mug, { price_amount: 1200 }, "EUR")).toBeNull();
    expect(unitPriceIn(mug, { price_amount: null }, "EUR")).toBe(9);
    expect(addonPriceIn({ price: 100 }, "ALL", "EUR")).toBeNull();
    expect(productCurrencies(pricing, variants)).toEqual(["ALL", "EUR"]);
  });
});

describe("the Agent's order line in the customer's currency", () => {
  it("stays in the product's currency until the customer's currency is known", () => {
    expect(pricedLine(pricing, variants, spec, { variant_format: "A4" })).toEqual({ currency: "ALL", unit: 2200 });
  });

  it("prices the variant and the chosen extras in euro when the customer pays in euro", () => {
    expect(pricedLine(pricing, variants, spec, { variant_format: "A3", addon_tray: true, [orderCurrencyField]: "EUR" })).toEqual({ currency: "EUR", unit: 34 });
  });

  it("keeps the product's own currency when the item has no price in the customer's (no conversion)", () => {
    expect(pricedLine(pricing, variants, spec, { variant_format: "A2", [orderCurrencyField]: "EUR" })).toEqual({ currency: "ALL", unit: 3500 });
    expect(pricedLine(pricing, variants, spec, { variant_format: "A4", addon_wrap: true, [orderCurrencyField]: "EUR" })).toEqual({ currency: "ALL", unit: 2300 });
  });

  it("offers the currency choice only for what the item has a price in", () => {
    expect(offeredCurrencies(pricing, variants, {})).toEqual(["ALL", "EUR"]);
    expect(offeredCurrencies(pricing, variants, { variant_format: "A2" })).toEqual(["ALL"]);
  });

  it("adds the currency as an optional choice, never a question of its own", () => {
    const version: VisualVersion = { id: "visual", businessId: "business", createdAt: "today", graph: { version: 2, name: "Shop", flows: [
      { id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product"] }], nodes: [
      { id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
      { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
      { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }], edges: [
      { id: "start-done", source: "start", target: "done", port: "next" }, { id: "product-done", source: "product", target: "done", port: "next" }] } };
    const [definition] = compileVisualProcesses(version);
    const data = { variants, lists: {}, attributes: {}, priceUnit: null, spec, fields: [], pricing };
    const composed = composeOrderForProduct(definition, data);
    expect(composed.fields.find(f => f.id === orderCurrencyField)).toMatchObject({ type: "choice", required: false, options: ["ALL", "EUR"] });
    expect(composed.steps.some(s => s.kind === "collect" && s.fieldId === orderCurrencyField)).toBe(false);
    // A lek-only item gets no currency choice at all.
    expect(composeOrderForProduct(definition, { ...data, variants: [variants[2]] }).fields.some(f => f.id === orderCurrencyField)).toBe(false);
  });
});
