import { describe, expect, it } from "vitest";
import { added, homePeriod, homeRange, money, placedOrdersCard } from "./model";

it("reads the period from the address, today by default", () => {
  expect(homePeriod("7")).toBe("7");
  expect(homePeriod("30")).toBe("30");
  expect(homePeriod("90")).toBe("90");
  expect(homePeriod("365")).toBe("365");
  expect(homePeriod("14")).toBe("today");
  expect(homePeriod(undefined)).toBe("today");
});

it("counts from the start of the first day in the business's time", () => {
  const now = new Date("2026-11-12T10:00:00Z");
  const today = homeRange("today", "Europe/Tirane", now);
  expect(today.from).toBe("2026-11-11T23:00:00.000Z");
  expect(today.tomorrowFrom).toBe("2026-11-12T23:00:00.000Z");
  expect(homeRange("7", "Europe/Tirane", now).from).toBe("2026-11-05T23:00:00.000Z");
});

it("writes added counts and money only when there is something", () => {
  expect(added(3, "të reja")).toBe("+3 të reja");
  expect(added(0, "të reja")).toBeUndefined();
  expect(money([{ total_amount: 120, currency: "EUR" }, { total_amount: "64.4", currency: "eur" }, { total_amount: null, currency: "EUR" }, { total_amount: 20, currency: "USD" }]))
    .toBe("184 € · 20 USD");
  expect(money([])).toBe("");
});

describe("orders card from the shared definition", () => {
  it("counts orders placed in the database (no row limit), with and without a stated total, and keeps currencies apart", () => {
    const card = placedOrdersCard({ totals: [{ currency: "ALL", n: 1200, total: 2640000 }, { currency: "EUR", n: 11, total: 363.5 }], gaps: { ordersWithoutValue: 2 } });
    expect(card.count).toBe(1213);
    expect(card.value).toBe(`${(2640000).toLocaleString("sq-AL")} Lekë · ${(363.5).toLocaleString("sq-AL", { maximumFractionDigits: 2 })} €`);
  });
  it("is zero with no orders, and never invents a currency", () => {
    expect(placedOrdersCard({ totals: [], gaps: {} })).toEqual({ count: 0, value: "" });
    expect(placedOrdersCard({ totals: [{ currency: null, n: 1, total: 50 }], gaps: {} }).value).toBe("");
  });
});
