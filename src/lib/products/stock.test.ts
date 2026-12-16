import { describe, expect, it } from "vitest";
import { catalogStockState, effectiveQuantity, hasStockFor, productStockFact, stockModeFor, stockSufficiency, parseStockQuantity, stockFact } from "./stock";
import { parseStockForm } from "./parse";

describe("stock rules shared by the form, the list, the agent and the order check", () => {
  it("counts stock exactly when a count was typed; a unique piece stays its own choice", () => {
    expect(stockModeFor("count", [null, null])).toBe("off");
    expect(stockModeFor("count", [null, 0])).toBe("tracked");
    expect(stockModeFor("off", [4])).toBe("tracked");
    expect(stockModeFor("unique", [1])).toBe("unique");
  });
  it("treats a blank count as no count and refuses a negative one", () => {
    expect(parseStockQuantity("")).toEqual({ quantity: null });
    expect(parseStockQuantity("2,5")).toEqual({ quantity: 2.5 });
    expect(parseStockQuantity("-1")).toHaveProperty("error");
  });
  it("counts only tracked or unique stock that is not owned by the website, and a variant's own count first", () => {
    expect(effectiveQuantity({ stock_mode: "off", stock_quantity: 4 })).toBeNull();
    expect(effectiveQuantity({ stock_mode: "tracked", stock_quantity: 4, source: "linked" })).toBeNull();
    expect(effectiveQuantity({ stock_mode: "tracked", stock_quantity: 4 }, { stock_quantity: 1 })).toBe(1);
    expect(effectiveQuantity({ stock_mode: "tracked", stock_quantity: 4 }, { stock_quantity: null })).toBe(4);
  });
  it("tells customers only in stock or out of stock, never a count", () => {
    expect(stockFact(12)).toBe("në gjendje");
    expect(stockFact(1)).toBe("në gjendje");
    expect(stockFact(0)).toBe("ka mbaruar");
    expect(stockFact(null)).toBeNull();
    const counted = { stock_mode: "tracked" as const, stock_quantity: null };
    expect(productStockFact(counted, [{ stock_quantity: 2 }, { stock_quantity: 0 }])).toBe("në gjendje vetëm për disa zgjedhje");
    expect(productStockFact({ stock_mode: "tracked", stock_quantity: 2 }, [])).toBe("në gjendje");
  });
  it("blocks an order only for counted stock below the quantity", () => {
    expect(hasStockFor({ stock_mode: "off" }, null, 99)).toBe(true);
    expect(hasStockFor({ stock_mode: "tracked", stock_quantity: 1 }, null, 2)).toBe(false);
    expect(hasStockFor({ stock_mode: "tracked", stock_quantity: 0 }, { stock_quantity: 3 }, 2)).toBe(true);
  });
  it("shows the list state from every active choice", () => {
    const product = { stock_mode: "tracked" as const, stock_quantity: null };
    expect(catalogStockState(product, [{ stock_quantity: 0 }, { stock_quantity: 0 }])).toBe("out");
    expect(catalogStockState(product, [{ stock_quantity: 0 }, { stock_quantity: 9 }])).toBe("low");
    expect(catalogStockState(product, [{ stock_quantity: 9 }, { stock_quantity: 0, is_active: false }])).toBe("in_stock");
    expect(catalogStockState(product, [])).toBeNull();
  });
});

describe("the product form's stock section", () => {
  const form = (entries: Record<string, string>) => { const data = new FormData(); for (const [k, v] of Object.entries(entries)) data.set(k, v); return data; };
  it("keeps what is stored when the form has no stock section", () => {
    expect(parseStockForm(form({}))).toEqual({ stock: null });
  });
  it("derives the mode from the counts typed, with each variant's own count", () => {
    expect(parseStockForm(form({ stock_mode: "count", stock_quantity: "", variant_stock_json: JSON.stringify([{ options: { gjatesia: " 80 " }, quantity: "3" }, { options: { gjatesia: "120" }, quantity: "" }]) })))
      .toEqual({ stock: { mode: "tracked", quantity: null, variants: [{ options: { gjatesia: "80" }, quantity: 3 }, { options: { gjatesia: "120" }, quantity: null }] } });
    expect(parseStockForm(form({ stock_mode: "unique", stock_quantity: "1" }))).toEqual({ stock: { mode: "unique", quantity: 1, variants: [] } });
    expect(parseStockForm(form({ stock_mode: "count", stock_quantity: "7" }))).toEqual({ stock: { mode: "tracked", quantity: 7, variants: [] } });
    expect(parseStockForm(form({ stock_mode: "count", stock_quantity: "0" }))).toEqual({ stock: { mode: "tracked", quantity: 0, variants: [] } });
  });
  it("does not count stock without a count, and refuses a negative count or a unique piece with none", () => {
    expect(parseStockForm(form({ stock_mode: "count", stock_quantity: "" }))).toEqual({ stock: { mode: "off", quantity: null, variants: [] } });
    expect(parseStockForm(form({ stock_mode: "count", stock_quantity: "-2" }))).toHaveProperty("error");
    expect(parseStockForm(form({ stock_mode: "unique", stock_quantity: "" }))).toHaveProperty("error");
  });
});

describe("stock sufficiency for a quantity the customer asks about", () => {
  const counted = { stock_mode: "tracked", stock_quantity: 38, source: "manual" } as never;
  it("answers enough or not enough without the count, and nothing for stock that is not counted", () => {
    expect(stockSufficiency(counted, [], 3)).toBe("enough");
    expect(stockSufficiency(counted, [], 38)).toBe("enough");
    expect(stockSufficiency(counted, [], 50)).toBe("not_enough");
    expect(stockSufficiency({ stock_mode: "untracked", stock_quantity: null, source: "manual" } as never, [], 3)).toBe("not_counted");
  });
  it("with variants, is enough when one of them has that many", () => {
    expect(stockSufficiency(counted, [{ stock_quantity: 2 }, { stock_quantity: 6 }], 5)).toBe("enough");
    expect(stockSufficiency(counted, [{ stock_quantity: 2 }, { stock_quantity: 4 }], 5)).toBe("not_enough");
  });
});
