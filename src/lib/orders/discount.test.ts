import { describe, expect, it } from "vitest";
import { readDiscount } from "./manual";

describe("the discount staff send with a new order", () => {
  it("is absent, or one of the three kinds with a positive value", () => {
    expect(readDiscount(undefined)).toBeNull();
    expect(readDiscount(null)).toBeNull();
    expect(readDiscount({ kind: "per_item", value: 200 })).toEqual({ kind: "per_item", value: 200 });
    expect(readDiscount({ kind: "order", value: 150.456, evidence: "  150 lekë më lirë  " })).toEqual({ kind: "order", value: 150.46, evidence: "150 lekë më lirë" });
    expect(readDiscount({ kind: "percent", value: 100 })).toEqual({ kind: "percent", value: 100 });
  });
  it("refuses an unknown kind, a value at or below zero, a percentage over 100 and a malformed body", () => {
    for (const raw of [{ kind: "free", value: 1 }, { kind: "order", value: 0 }, { kind: "order", value: -5 }, { kind: "percent", value: 101 },
      { kind: "order", value: "200" }, { kind: "order", value: Number.NaN }, { kind: "order", value: 1, evidence: 3 }, [], "200"]) {
      expect(readDiscount(raw)).toBeUndefined();
    }
  });
});
