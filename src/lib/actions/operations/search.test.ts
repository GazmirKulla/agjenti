import { expect, it } from "vitest";
import { orderSummary } from "./search";

it("counts the orders placed by currency, with the amount and the first and last date, and every status read", () => {
  const summary = orderSummary([
    { status: "submitted", currency: "ALL", total_amount: "1200.50", created_at: "2026-11-15T09:00:00Z" },
    { status: "submitted", currency: "EUR", total_amount: 25, created_at: "2026-12-10T11:24:06Z" },
    // Not an order placed (a status outside the contract, and an unreadable row): read and shown, never counted.
    { status: "cancelled", currency: "ALL", total_amount: 800, created_at: "2026-12-01T10:00:00Z" },
    { status: null, currency: null, total_amount: null, created_at: null },
  ], true);
  expect(summary).toMatchObject({
    counts: "placed", counted: 2, read: 4, complete: true,
    byStatus: { submitted: 2, cancelled: 1, unknown: 1 },
    byCurrency: { ALL: { count: 1, amount: 1200.5 }, EUR: { count: 1, amount: 25 } },
    firstAt: "2026-11-15T09:00:00Z", lastAt: "2026-12-10T11:24:06Z",
    apart: { pending_reconciliation: 0, not_placed: 2 },
  });
});

it("says when it did not count every match", () => {
  expect(orderSummary([], false)).toMatchObject({ counted: 0, complete: false, firstAt: null, lastAt: null });
});

it("finds a conversation or customer by its name or its username, written with or without @", async () => {
  const { nameOrUsernameFilter } = await import("./search");
  expect(nameOrUsernameFilter("participant_display_name", "participant_username", " @faqekuqe_ "))
    .toBe('participant_display_name.ilike."%@faqekuqe\\\\_%",participant_username.ilike."%faqekuqe\\\\_%"');
  // A comma, a parenthesis or a quote stays text, never filter syntax.
  expect(nameOrUsernameFilter("display_name", "username", 'Ana, "B" (x)'))
    .toBe('display_name.ilike."%Ana, \\"B\\" (x)%",username.ilike."%Ana, \\"B\\" (x)%"');
});
