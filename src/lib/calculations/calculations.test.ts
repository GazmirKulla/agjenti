import { describe, expect, it } from "vitest";
import { calculate, CALCULATOR_SPECS } from "./index";
import { ceilQuotient, multiply, quotient } from "@/lib/business-assistant/analytics/decimal";

describe("exact arithmetic for calculations", () => {
  it("multiplies and divides without binary error, rounding half away from zero", () => {
    expect(multiply(0.1, 3, 2)).toBe(0.3);
    expect(multiply(19.99, 3, 2)).toBe(59.97);
    expect(multiply(2200, 0.155, 2)).toBe(341);
    expect(multiply(0.125, 1, 2)).toBe(0.13);
    expect(multiply(-0.125, 1, 2)).toBe(-0.13);
    expect(quotient(1, 3, 2)).toBe(0.33);
    expect(quotient(5, 0, 2)).toBeNull();
    expect(ceilQuotient(1000, 300)).toBe(4);
    expect(ceilQuotient(900, 300)).toBe(3);
    expect(ceilQuotient(0, 300)).toBe(0);
    expect(ceilQuotient(10, 0)).toBeNull();
  });
});

describe("calculators", () => {
  it("discount: amount and discounted price, as the database rounds an order discount", () => {
    expect(calculate("discount", { price: 2200, percent: 15 })).toEqual({ ok: true, outputs: { discount_amount: 330, discounted_price: 1870 } });
    expect(calculate("discount", { price: 19.99, percent: 12.5 })).toEqual({ ok: true, outputs: { discount_amount: 2.5, discounted_price: 17.49 } });
    expect(calculate("discount", { price: 25, percent: 100 })).toEqual({ ok: true, outputs: { discount_amount: 25, discounted_price: 0 } });
  });
  it("margin: gross profit and gross margin; a missing cost is never assumed", () => {
    expect(calculate("margin", { price: 2200, cost: 1430 })).toEqual({ ok: true, outputs: { gross_profit: 770, gross_margin_percent: 35 } });
    expect(calculate("margin", { price: 2200 })).toEqual({ ok: false, error: "missing_input", field: "cost" });
    expect(calculate("margin", { price: 0, cost: 0 })).toEqual({ ok: true, outputs: { gross_profit: 0, gross_margin_percent: null } });
    expect(calculate("margin", { price: 100, cost: 130 })).toEqual({ ok: true, outputs: { gross_profit: -30, gross_margin_percent: -30 } });
    // Named as gross, never as net.
    expect(JSON.stringify(CALCULATOR_SPECS.margin)).not.toMatch(/net|neto/i);
  });
  it("target: what remains and how many more orders or units, rounded up; nothing without a divisor", () => {
    expect(calculate("target", { target: 100000, achieved: 60700, average_order: 2300 })).toEqual({ ok: true, outputs: { remaining: 39300, orders_needed: 18, units_needed: null } });
    expect(calculate("target", { target: 50000, achieved: 60700, unit_price: 2200 })).toEqual({ ok: true, outputs: { remaining: 0, orders_needed: null, units_needed: 0 } });
    expect(calculate("target", { target: 1000, achieved: 0.1, unit_price: 333.3 })).toEqual({ ok: true, outputs: { remaining: 999.9, orders_needed: null, units_needed: 3 } });
  });
  it("quote: quantity × unit price, then the discount, exact", () => {
    expect(calculate("quote", { quantity: 20, unit_price: 2200, percent: 10 })).toEqual({ ok: true, outputs: { subtotal: 44000, discount_amount: 4400, total: 39600 } });
    expect(calculate("quote", { quantity: 3, unit_price: 0.1 })).toEqual({ ok: true, outputs: { subtotal: 0.3, discount_amount: 0, total: 0.3 } });
  });
  it("refuses invalid, out-of-range, too precise and unknown inputs", () => {
    expect(calculate("discount", { price: 2200, percent: 120 })).toMatchObject({ ok: false, field: "percent" });
    expect(calculate("discount", { price: -1, percent: 10 })).toMatchObject({ ok: false, field: "price" });
    expect(calculate("discount", { price: 10.005, percent: 10 })).toMatchObject({ ok: false, field: "price" });
    expect(calculate("discount", { price: Number.NaN, percent: 10 })).toMatchObject({ ok: false, field: "price" });
    expect(calculate("quote", { quantity: 1.5, unit_price: 10 })).toMatchObject({ ok: false, field: "quantity" });
    expect(calculate("discount", { price: 10, percent: 10, formula: 1 })).toMatchObject({ ok: false, error: "invalid_input", field: "formula" });
  });
});
