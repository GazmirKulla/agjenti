import { expect, it } from "vitest";
import { inboxFilter, inboxFiltersFor } from "./inbox-filters";

it("offers the filters that fit what the business sells", () => {
  expect(inboxFiltersFor(["products", "knowledge"])).toEqual(["awaiting", "orders", "lead"]);
  expect(inboxFiltersFor(["services"])).toEqual(["awaiting", "contact"]);
  expect(inboxFiltersFor(["orders", "bookings"])).toEqual(["awaiting", "orders", "lead", "contact"]);
  expect(inboxFiltersFor([])).toEqual(["awaiting", "contact"]);
});

it("accepts only the known filters", () => {
  expect(inboxFilter("orders")).toBe("orders");
  for (const value of ["all", "completed", "", null, undefined, 1]) expect(inboxFilter(value)).toBeNull();
});
