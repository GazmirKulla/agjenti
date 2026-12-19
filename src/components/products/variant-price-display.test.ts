import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VariantPriceDisplay } from "./variant-price-display";

const variants = (...prices: (number | null)[]) => prices.map((price_amount, i) => ({ options: { f: String(i) }, sku: null, price_amount, is_active: true }));

describe("the variant price choice in the product form", () => {
  it("stays hidden up to three prices, counting a variant without its own as the product's", () => {
    expect(renderToStaticMarkup(createElement(VariantPriceDisplay, { variants: variants(2200, 2200, 2700, 2700), basePrice: 2200, value: null }))).toBe("");
    expect(renderToStaticMarkup(createElement(VariantPriceDisplay, { variants: variants(1000, 2000, null, 3000), basePrice: 1000, value: null }))).toBe("");
  });
  it("shows above three, with the stored choice and automatic first", () => {
    const html = renderToStaticMarkup(createElement(VariantPriceDisplay, { variants: variants(1000, 2000, 3000, 4000), basePrice: null, value: "each" }));
    expect(html).toContain('name="variant_price_display_shown"');
    expect(html).toMatch(/<option value="" ?>Automatik/);
    expect(html).toMatch(/<option value="each" selected="">/);
  });
});
