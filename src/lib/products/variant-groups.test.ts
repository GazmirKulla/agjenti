import { describe, expect, it } from "vitest";
import type { BusinessField } from "@/lib/items/fields";
import { renderPriceSlots, UNVERIFIED_SLOTS } from "./entity-bridge";
import { matchVariant, variantDetails, variantGroups, variantPresentation, variantPrices, variantFieldId, type ProductVariant } from "./variants";

// The engine groups the variants a customer is told together from the stored values; how a group is said stays the
// model's. Zana Store, 2026-12-17: the same question gave a line per variant in 2 of 3 replies.
const v = (options: Record<string, string>, price: number | null, extra: Partial<ProductVariant> = {}): ProductVariant =>
  ({ options, sku: null, price_amount: price, is_active: true, ...extra });
const format: BusinessField[] = [{ key: "format", label: "Formati", type: "select", variant: true }];
const twoChoices: BusinessField[] = [{ key: "masa", label: "Masa", type: "select", variant: true }, { key: "ngjyra", label: "Ngjyra", type: "select", variant: true }];
const puzzle = [
  v({ format: "40×30 cm · 48 copëza" }, 2700), v({ format: "32×22 cm · 24 copëza" }, 2200), v({ format: "32×22 cm · 54 copëza" }, 2200),
  v({ format: "32×22 cm · 96 copëza" }, 2200), v({ format: "40×30 cm · 108 copëza" }, 2700), v({ format: "A2 - 216 copëza" }, 4500, { is_active: false }),
];
const base = { price: 2200, currency: "ALL" };
/** Every combination of the values a group names, as the customer would read it. */
const combinations = (group: ProductVariant[]) => {
  const keys = [...new Set(group.flatMap(item => Object.keys(item.options)))];
  return keys.reduce<string[][]>((all, key) => all.flatMap(prefix => [...new Set(group.map(item => item.options[key]))].map(value => [...prefix, value])), [[]])
    .map(values => JSON.stringify(values));
};

describe("variants grouped by what the customer is told", () => {
  it("says variants with one choice and the same price once, in the order of their first variant, without inactive ones", () => {
    expect(variantDetails(puzzle, format, base)).toBe(
      "Formati [40×30 cm · 48 copëza | 40×30 cm · 108 copëza] (#1): 2700 ALL; Formati [32×22 cm · 24 copëza | 32×22 cm · 54 copëza | 32×22 cm · 96 copëza] (#2): 2200 ALL");
  });

  it("reads one variant as before", () => {
    expect(variantDetails([v({ masa: "S", ngjyra: "E kuqe" }, 1000)], twoChoices, base)).toBe("Masa S, Ngjyra E kuqe: 1000 ALL");
  });

  it("names each choice once when the variants at one price are every combination of their values", () => {
    const shirts = ["2", "4", "6", "8"].flatMap(masa => ["E bardhë", "E zezë"].map(ngjyra => v({ masa, ngjyra }, 1200)));
    expect(variantDetails(shirts, twoChoices, base)).toBe("Masa [2 | 4 | 6 | 8], Ngjyra [E bardhë | E zezë] (#1): 1200 ALL");
    expect(variantDetails(shirts.map(item => item.options.ngjyra === "E zezë" ? item : { ...item, price_amount: 1000 }), twoChoices, base))
      .toBe("Masa [2 | 4 | 6 | 8], Ngjyra E bardhë (#1): 1000 ALL; Masa [2 | 4 | 6 | 8], Ngjyra E zezë (#2): 1200 ALL");
  });

  it("never names a combination that does not exist or has another price", () => {
    const jackets = [v({ masa: "S", ngjyra: "E kuqe" }, 1000), v({ masa: "S", ngjyra: "Blu" }, 1200), v({ masa: "M", ngjyra: "E kuqe" }, 1200),
      v({ masa: "M", ngjyra: "Blu" }, 1000), v({ masa: "L", ngjyra: "E kuqe" }, 1000), v({ masa: "L", ngjyra: "Blu" }, 1000), v({ masa: "XL", ngjyra: "Blu" }, 1000)];
    expect(variantDetails(jackets, twoChoices, base)).toBe(
      "Masa [S | L], Ngjyra E kuqe (#1): 1000 ALL; Masa [M | L | XL], Ngjyra Blu (#2): 1000 ALL; Masa S, Ngjyra Blu: 1200 ALL; Masa M, Ngjyra E kuqe: 1200 ALL");
    const groups = variantGroups(jackets, item => String(item.price_amount));
    for (const group of groups) {
      expect(new Set(group.map(item => item.price_amount)).size).toBe(1);
      expect(combinations(group).sort()).toEqual(group.map(item => JSON.stringify(Object.values(item.options))).sort());
    }
    expect(groups.flat()).toHaveLength(jackets.length);
  });

  it("keeps a variant apart when it misses a choice the others have, or repeats another's values", () => {
    expect(variantDetails([v({ masa: "S", ngjyra: "E kuqe" }, 1000), v({ masa: "M" }, 1000)], twoChoices, base)).toBe("Masa S, Ngjyra E kuqe: 1000 ALL; Masa M: 1000 ALL");
    expect(variantDetails([v({ format: "A4" }, 1000, { sku: "1" }), v({ format: "A4" }, 1000, { sku: "2" })], format, base)).toBe("Formati A4: 1000 ALL; Formati A4: 1000 ALL");
  });

  it("gives a variant without a price the product's price, and says no price when there is none", () => {
    expect(variantDetails([v({ format: "A4" }, null), v({ format: "A3" }, 2200), v({ format: "A2" }, 4500)], format, base)).toBe("Formati [A4 | A3] (#1): 2200 ALL; Formati A2: 4500 ALL");
    expect(variantDetails([v({ format: "A4" }, null), v({ format: "A3" }, null)], format, { price: null, currency: "ALL" })).toBe("Formati [A4 | A3]");
  });

  it("keeps variants with another stock fact apart, also at the same price", () => {
    const fields: BusinessField[] = [{ key: "gjatesia", label: "Gjatësia", type: "select", variant: true, unit: "cm" }];
    const boards = [v({ gjatesia: "80" }, 500), v({ gjatesia: "100" }, 500), v({ gjatesia: "120" }, 500)];
    expect(variantDetails(boards, fields, base, item => item.options.gjatesia === "100" ? "ka mbaruar" : "në gjendje"))
      .toBe("Gjatësia [80 cm | 120 cm] (#1): 500 ALL (në gjendje); Gjatësia 100 cm: 500 ALL (ka mbaruar)");
  });

  it("gives each entry of several variants one price-slot name and keeps every variant's own, with the order's reading unchanged", () => {
    const { details, prices } = variantPresentation(puzzle, format, base);
    expect(details).toContain("(#2): 2200 ALL");
    expect(prices).toEqual({ ...variantPrices(puzzle, format, base.price), "#1": 2700, "#2": 2200 });
    expect(variantPrices(puzzle, format, base.price)).toEqual({ "40×30 cm · 48 copëza": 2700, "32×22 cm · 24 copëza": 2200, "32×22 cm · 54 copëza": 2200, "32×22 cm · 96 copëza": 2200, "40×30 cm · 108 copëza": 2700 });
    const product = { id: "p1", name: "Foto në Puzzle", price_amount: 2200, price_mode: "range" as const, price_max: 2700, currency: "ALL", variantPrices: prices };
    expect(renderPriceSlots("24, 54 ose 96 copëza: [[price:p1:#2]]; 48 ose 108: [[price:p1: #1 ]]", [product])).toBe("24, 54 ose 96 copëza: 2200 ALL; 48 ose 108: 2700 ALL");
    expect(renderPriceSlots("54 copëza: [[price:p1:32×22 cm · 54 copëza]]", [product])).toBe("54 copëza: 2200 ALL");
    // The bracketed entry is not a name, and an entry number the product does not have is never guessed at.
    expect(renderPriceSlots("[[price:p1:32×22 cm · 24 copëza | 32×22 cm · 54 copëza]]", [product])).toBe(UNVERIFIED_SLOTS.price);
    expect(renderPriceSlots("[[price:p1:#3]]", [product])).toBe(UNVERIFIED_SLOTS.price);
    expect(matchVariant(puzzle, { [variantFieldId("format")]: "32×22 cm · 96 copëza" })).toBe(puzzle[3]);
  });

  it("gives no slot name to a single variant or to variants without a price, and never one a variant already uses", () => {
    expect(variantPresentation([v({ format: "A4" }, 1000), v({ format: "A3" }, 1200)], format, base).prices).toEqual({ A4: 1000, A3: 1200 });
    expect(variantPresentation([v({ format: "A4" }, null), v({ format: "A3" }, null)], format, { price: null, currency: "ALL" }).prices).toEqual({});
    const taken = variantPresentation([v({ format: "#1" }, 900), v({ format: "A4" }, 1000), v({ format: "A3" }, 1000)], format, base);
    expect(taken.details).toBe("Formati #1: 900 ALL; Formati [A4 | A3] (#2): 1000 ALL");
    const clash = variantPresentation([v({ format: "A4" }, 1000), v({ format: "A3" }, 1000), v({ format: "#1" }, 900)], format, base);
    expect(clash.details).toBe("Formati [A4 | A3] (##1): 1000 ALL; Formati #1: 900 ALL");
    expect(clash.prices).toMatchObject({ "#1": 900, "##1": 1000 });
  });
});
