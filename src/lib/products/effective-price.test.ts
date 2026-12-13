import { expect, it } from "vitest";
import { effectivePrice, otherEffectivePrices } from "./effective-price";

const from = { price_amount: 2200, price_mode: "from", price_max: null, currency: "ALL" };
it("reads the price from the variants on sale: their range, or one price when they are the same", () => {
  expect(effectivePrice(from, [{ price_amount: 2200 }, { price_amount: 2700 }, { price_amount: 900, is_active: false }])).toEqual({ price_amount: 2200, price_mode: "range", price_max: 2700 });
  expect(effectivePrice(from, [{ price_amount: 2200 }, { price_amount: 2200 }])).toEqual({ price_amount: 2200, price_mode: "fixed", price_max: null });
});
it("gives a variant without its own price the product's fixed one, and says 'from' when there is none to give", () => {
  expect(effectivePrice({ ...from, price_mode: "fixed", price_amount: 1000 }, [{ price_amount: null }, { price_amount: 1200 }])).toEqual({ price_amount: 1000, price_mode: "range", price_max: 1200 });
  expect(effectivePrice(from, [{ price_amount: null }, { price_amount: 2700 }])).toEqual({ price_amount: 2700, price_mode: "from", price_max: null });
});
it("keeps a product's own price without priced variants, and a price on request", () => {
  expect(effectivePrice(from)).toEqual({ price_amount: 2200, price_mode: "from", price_max: null });
  expect(effectivePrice({ ...from, price_mode: "range", price_max: 3000 }, [{ price_amount: null }])).toEqual({ price_amount: 2200, price_mode: "range", price_max: 3000 });
  expect(effectivePrice({ ...from, price_mode: "request", price_amount: null }, [{ price_amount: 5 }])).toMatchObject({ price_amount: null, price_mode: "request" });
});
it("summarises each other currency from the business's own numbers", () => {
  expect(otherEffectivePrices(from, [{ price_amount: 2200, other_prices: { EUR: 25 } }, { price_amount: 2700, other_prices: { EUR: 30, USD: 33 } }]))
    .toEqual([{ currency: "EUR", price_amount: 25, price_mode: "range", price_max: 30 }, { currency: "USD", price_amount: 33, price_mode: "from", price_max: null }]);
  expect(otherEffectivePrices({ ...from, price_mode: "fixed", other_prices: { EUR: 25 } })).toEqual([{ currency: "EUR", price_amount: 25, price_mode: "fixed", price_max: null }]);
});
