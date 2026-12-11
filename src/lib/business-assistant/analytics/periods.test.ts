import { describe, expect, it } from "vitest";
import { Temporal } from "temporal-polyfill";
import { resolvePeriod, type PeriodInput } from "./periods";

const TZ = "Europe/Tirane";
const at = (iso: string) => Temporal.Instant.from(iso);
const ok = (input: PeriodInput, now: string, compare: "none" | "previous_period" | "previous_elapsed" = "none", tz = TZ, future = false) => {
  const r = resolvePeriod(input, compare, tz, at(now), future);
  if (!r.ok) throw new Error(r.error);
  return r.period;
};
const refused = (input: PeriodInput, now = "2026-12-11T10:00:00Z", future = false) => {
  const r = resolvePeriod(input, "none", TZ, at(now), future);
  return r.ok ? "resolved" : r.error;
};

describe("periods in the business time zone, half-open", () => {
  it("today starts at local midnight, not UTC midnight", () => {
    // 00:30 local on 1 December is still 30 November in UTC.
    const p = ok({ period: "today" }, "2026-11-30T23:30:00Z");
    expect(p.current).toMatchObject({ from: "2026-11-30T23:00:00Z", to: "2026-12-01T23:00:00Z", firstDay: "2026-12-01", lastDay: "2026-12-01", days: 1, inProgress: true });
  });

  it("yesterday is finished and its comparison is the day before", () => {
    const p = ok({ period: "yesterday" }, "2026-12-11T10:00:00Z", "previous_period");
    expect(p.current).toMatchObject({ firstDay: "2026-12-10", lastDay: "2026-12-10", inProgress: false });
    expect(p.previous).toMatchObject({ firstDay: "2026-12-09", lastDay: "2026-12-09", applied: "previous_period" });
  });

  it("weeks run Monday to Sunday", () => {
    // Friday 11 December 2026.
    expect(ok({ period: "this_week" }, "2026-12-11T10:00:00Z").current).toMatchObject({ firstDay: "2026-12-07", lastDay: "2026-12-13", days: 7 });
    expect(ok({ period: "last_week" }, "2026-12-11T10:00:00Z").current).toMatchObject({ firstDay: "2026-11-30", lastDay: "2026-12-06", inProgress: false });
    // On a Monday, this week is that Monday.
    expect(ok({ period: "this_week" }, "2026-12-07T08:00:00Z").current.firstDay).toBe("2026-12-07");
    // On a Sunday late at night, still the same week.
    expect(ok({ period: "this_week" }, "2026-12-13T22:30:00Z").current.firstDay).toBe("2026-12-07");
  });

  it("months, month transitions and year transitions", () => {
    expect(ok({ period: "this_month" }, "2026-12-11T10:00:00Z").current).toMatchObject({ firstDay: "2026-12-01", lastDay: "2026-12-31", days: 31, inProgress: true });
    expect(ok({ period: "last_month" }, "2026-12-11T10:00:00Z").current).toMatchObject({ firstDay: "2026-11-01", lastDay: "2026-11-30", days: 30 });
    // January: last month is December of the year before.
    expect(ok({ period: "last_month" }, "2027-01-05T10:00:00Z").current).toMatchObject({ firstDay: "2026-12-01", lastDay: "2026-12-31" });
    expect(ok({ period: "this_month" }, "2027-01-05T10:00:00Z", "previous_period").previous).toMatchObject({ firstDay: "2026-12-01", lastDay: "2026-12-31" });
    // 31 December 23:30 local is still December, though it is 22:30 UTC.
    expect(ok({ period: "this_month" }, "2026-12-31T22:30:00Z").current.firstDay).toBe("2026-12-01");
    // 1 January 00:30 local is January, though it is still 31 December in UTC.
    expect(ok({ period: "this_month" }, "2026-12-31T23:30:00Z").current.firstDay).toBe("2027-01-01");
  });

  it("a daylight-saving day is as long as it really is", () => {
    // 25 October 2026: clocks go back in Tirane; the day lasts 25 hours.
    const p = ok({ period: "yesterday" }, "2026-10-26T10:00:00Z");
    expect(p.current).toMatchObject({ from: "2026-10-24T22:00:00Z", to: "2026-10-25T23:00:00Z" });
    // 29 March 2026: clocks go forward; 23 hours.
    const s = ok({ period: "yesterday" }, "2026-03-30T10:00:00Z");
    expect(Date.parse(s.current.to) - Date.parse(s.current.from)).toBe(23 * 3_600_000);
  });

  it("last N days include today; the comparison is the N days before", () => {
    const p = ok({ period: "last_n_days", days: 7 }, "2026-12-11T10:00:00Z", "previous_period");
    expect(p.current).toMatchObject({ firstDay: "2026-12-05", lastDay: "2026-12-11", days: 7, inProgress: true });
    expect(p.previous).toMatchObject({ firstDay: "2026-11-28", lastDay: "2026-12-04", days: 7 });
  });

  it("explicit ranges include both dates; the comparison has the same length", () => {
    const p = ok({ period: "range", from: "2026-11-01", to: "2026-11-15" }, "2026-12-11T10:00:00Z", "previous_period");
    expect(p.current).toMatchObject({ firstDay: "2026-11-01", lastDay: "2026-11-15", days: 15, inProgress: false });
    expect(p.previous).toMatchObject({ firstDay: "2026-10-17", lastDay: "2026-10-31", days: 15 });
    // Across the daylight-saving change the bounds are still local midnights.
    expect(p.previous!.from).toBe("2026-10-16T22:00:00Z");
  });

  it("previous_elapsed compares the same elapsed part, cut at the end of the shorter unit", () => {
    // 11 December 14:30 local: this month so far against 1 November 00:00 to 11 November 14:30.
    const p = ok({ period: "this_month" }, "2026-12-11T13:30:00Z", "previous_elapsed");
    expect(p.previous).toMatchObject({ from: "2026-10-31T23:00:00Z", to: "2026-11-11T13:30:00Z", applied: "previous_elapsed", cutAtElapsed: true, lastDay: "2026-11-11" });
    // 31 March: February has no 31st, so the comparison is all of February.
    const m = ok({ period: "this_month" }, "2026-03-31T10:00:00Z", "previous_elapsed");
    expect(m.previous).toMatchObject({ firstDay: "2026-02-01", lastDay: "2026-02-28", cutAtElapsed: false, applied: "previous_elapsed" });
    // Today so far against yesterday up to the same time.
    const t = ok({ period: "today" }, "2026-12-11T09:15:00Z", "previous_elapsed");
    expect(t.previous).toMatchObject({ from: "2026-12-09T23:00:00Z", to: "2026-12-10T09:15:00Z" });
  });

  it("a finished period says previous_elapsed was the same span, never silently another", () => {
    const p = ok({ period: "last_month" }, "2026-12-11T10:00:00Z", "previous_elapsed");
    expect(p.previous).toMatchObject({ applied: "previous_period", asked: "previous_elapsed", firstDay: "2026-10-01", lastDay: "2026-10-31" });
  });

  it("refuses instead of guessing", () => {
    expect(refused({ period: "last_n_days" })).toBe("days_required");
    expect(refused({ period: "this_month", days: 3 })).toBe("days_not_used");
    expect(refused({ period: "range", from: "2026-11-01" })).toBe("range_required");
    expect(refused({ period: "today", from: "2026-11-01", to: "2026-11-02" })).toBe("range_not_used");
    expect(refused({ period: "range", from: "2026-11-31", to: "2026-12-02" })).toBe("invalid_date");
    expect(refused({ period: "range", from: "2026-12-05", to: "2026-12-01" })).toBe("range_order");
    expect(refused({ period: "range", from: "2025-01-01", to: "2026-12-01" })).toBe("range_too_long");
    expect(refused({ period: "last_n_days", days: 400 })).toBe("range_too_long");
    expect(refused({ period: "range", from: "2027-02-01", to: "2027-02-10" })).toBe("period_in_future");
    expect(resolvePeriod({ period: "today" }, "none", "Not/AZone", at("2026-12-11T10:00:00Z"))).toEqual({ ok: false, error: "invalid_timezone" });
  });

  it("appointments may lie ahead", () => {
    expect(refused({ period: "range", from: "2027-02-01", to: "2027-02-10" }, "2026-12-11T10:00:00Z", true)).toBe("resolved");
  });

  it("a range that reaches past today is in progress", () => {
    expect(ok({ period: "range", from: "2026-12-01", to: "2026-12-20" }, "2026-12-11T10:00:00Z").current.inProgress).toBe(true);
  });

  it("resolves in another business's zone", () => {
    expect(ok({ period: "today" }, "2026-12-11T16:00:00Z", "none", "Asia/Tokyo").current).toMatchObject({ firstDay: "2026-12-12", from: "2026-12-11T15:00:00Z" });
  });
});
