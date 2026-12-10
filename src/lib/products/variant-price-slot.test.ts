import { expect, it } from "vitest";
import { renderPriceSlots } from "./entity-bridge";

// Zana Store, 2026-12-10: every format got the product's own price slot ("from 2200"), A3 at 2700 included.
const puzzle = { id: "p1", name: "Puzzle", price_amount: 2200, price_mode: "range" as const, price_max: 4500, price_unit: "copë", currency: "ALL",
  variantPrices: { "A3 - 48 copëza": 2700, "A4 - 24 copëza": 2200 } };

it("writes each variant's own price where the reply placed its variant price slot", () => {
  expect(renderPriceSlots("• A3: [[price:p1:A3 - 48 copëza]]\n• A4: [[price:p1: a4  - 24 copëza ]]", [puzzle]))
    .toBe("• A3: 2700 ALL\n• A4: 2200 ALL");
  expect(renderPriceSlots("Puzzle: [[price:p1]]", [puzzle])).toBe("Puzzle: nga 2200 deri 4500 ALL për copë");
});

it("never guesses a variant the product does not have", () => {
  expect(renderPriceSlots("[[price:p1:A3 me 24 copëza]]", [puzzle])).toBe("[çmim i paverifikuar]");
  expect(renderPriceSlots("[[price:p9:A3 - 48 copëza]]", [puzzle])).toBe("[çmim i paverifikuar]");
});

it("says a product's name once when the model also wrote it beside the slot", async () => {
  const { renderProductReferences } = await import("./entity-bridge");
  const catalog = [{ id: "p1", name: "Puzzle me Personazhe" }];
  expect(renderProductReferences("[[product:p1]] Puzzle me Personazhe është prej druri.", catalog).reply).toBe("Puzzle me Personazhe është prej druri.");
  expect(renderProductReferences("Për puzzle me personazhe [[product:p1]]:", catalog).reply).toBe("Për Puzzle me Personazhe:");
  expect(renderProductReferences("[[product:p1]] Puzzle me Personazhet e tjera", catalog).reply).toBe("Puzzle me Personazhe Puzzle me Personazhet e tjera");
});
