import { describe, expect, it } from "vitest";
import { statusLabels } from "@/components/dashboard/ui";
import { lastOrderChange, ORDER_STATUSES, orderFacts, orderStatusLabel, orderStatusMeaning } from "./status";

describe("order statuses", () => {
  it("are the database's statuses, each with the label the panel shows and what it proves", () => {
    // orders_status_check in production: draft, confirmed, submitted, failed, pending_reconciliation.
    expect(Object.keys(ORDER_STATUSES).sort()).toEqual(["confirmed", "draft", "failed", "pending_reconciliation", "submitted"]);
    for (const [key, status] of Object.entries(ORDER_STATUSES)) expect(statusLabels[key]).toBe(status.label);
    expect(orderStatusLabel("submitted")).toBe("E përcjellë");
    expect(orderStatusLabel("unknown_key")).toBe("unknown_key");
    expect(orderStatusMeaning("unknown_key")).toBeNull();
  });

  it("never let a forwarded or confirmed order read as delivered", () => {
    for (const status of ["confirmed", "submitted"] as const) expect(orderStatusMeaning(status)).toMatch(/nothing about preparation, shipping or delivery/);
  });
});

describe("orderFacts", () => {
  const base = { id: "o1", orderNumber: 1002, status: "submitted", items: [{ name: "Puzzle", quantity: 1 }], createdAt: "2026-11-15T10:00:00Z", updatedAt: "2026-11-15T10:05:00Z" };
  const now = Date.parse("2026-12-07T10:00:00Z");

  it("states what is unknown: no website status, no parcel, the days since the last change", () => {
    expect(orderFacts({ ...base, sent: true }, now)).toMatchObject({ ref: "order:o1", number: 1002, statusLabel: "E përcjellë", onBusinessWebsite: true,
      websiteStatus: null, shipment: null, lastChangeAt: "2026-11-15T10:05:00Z", daysSinceLastChange: 21 });
  });

  it("takes the latest change from the website's status or the courier's, and keeps contact details out", () => {
    const facts = orderFacts({ ...base, websiteStatus: { key: "completed", label: "E dorëzuar", at: "2026-12-03T09:00:00Z" },
      shipment: { courier: "Korrieri", status: "Në rrugë", statusAt: "2026-12-01T09:00:00Z" } }, now);
    expect(facts).toMatchObject({ websiteStatus: { label: "E dorëzuar", at: "2026-12-03T09:00:00Z" }, lastChangeAt: "2026-12-03T09:00:00Z", daysSinceLastChange: 4 });
    expect(JSON.stringify(facts)).not.toMatch(/phone|address/);
    expect(lastOrderChange(null, "not a date", undefined)).toBeNull();
  });
});
