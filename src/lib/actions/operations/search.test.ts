import { expect, it } from "vitest";
import { orderSummary } from "./search";

it("counts every order by status and currency, with the amount and the first and last date", () => {
  const summary = orderSummary([
    { status: "submitted", currency: "ALL", total_amount: "1200.50", created_at: "2026-11-15T09:00:00Z" },
    { status: "submitted", currency: "EUR", total_amount: 25, created_at: "2026-12-10T11:24:06Z" },
    { status: "cancelled", currency: "ALL", total_amount: 800, created_at: "2026-12-01T10:00:00Z" },
    { status: null, currency: null, total_amount: null, created_at: null },
  ], true);
  expect(summary).toEqual({
    counted: 4, complete: true,
    byStatus: { submitted: 2, cancelled: 1, unknown: 1 },
    byCurrency: { ALL: { count: 2, amount: 2000.5 }, EUR: { count: 1, amount: 25 }, unknown: { count: 1, amount: 0 } },
    firstAt: "2026-11-15T09:00:00Z", lastAt: "2026-12-10T11:24:06Z",
  });
});

it("says when it did not count every match", () => {
  expect(orderSummary([], false)).toMatchObject({ counted: 0, complete: false, firstAt: null, lastAt: null });
});
