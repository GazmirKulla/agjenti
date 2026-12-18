import { describe, expect, it } from "vitest";
import { added, homePeriod, homeRange, money, placedOrdersCard } from "./model";

it("reads the period from the address, today by default; installed apps' rolling periods still count", () => {
  expect(homePeriod("last_month")).toBe("last_month");
  expect(homePeriod("7")).toBe("7");
  expect(homePeriod("30")).toBe("30");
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

it("covers whole calendar days: yesterday, this week from Monday, this month, last month", () => {
  // Thursday 12 November 2026, Tirana (UTC+1).
  const now = new Date("2026-11-12T10:00:00Z");
  const span = (period: Parameters<typeof homeRange>[0]) => { const range = homeRange(period, "Europe/Tirane", now); return [range.from, range.to]; };
  expect(span("yesterday")).toEqual(["2026-11-10T23:00:00.000Z", "2026-11-11T23:00:00.000Z"]);
  expect(span("week")).toEqual(["2026-11-08T23:00:00.000Z", "2026-11-12T23:00:00.000Z"]);
  expect(span("month")).toEqual(["2026-10-31T23:00:00.000Z", "2026-11-12T23:00:00.000Z"]);
  expect(span("last_month")).toEqual(["2026-09-30T22:00:00.000Z", "2026-10-31T23:00:00.000Z"]);
  // On a Monday the week is that day alone; on the 1st last month is the whole previous month.
  expect(homeRange("week", "Europe/Tirane", new Date("2026-11-09T10:00:00Z")).firstDay).toBe("2026-11-09");
  expect(homeRange("last_month", "Europe/Tirane", new Date("2026-01-01T10:00:00Z")).firstDay).toBe("2025-12-01");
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
