import { expect, it } from "vitest";
import { albanianDate, shortDateTime } from "./albanian-date";

it("writes the month in Albanian whatever the browser knows, in the given timezone", () => {
  expect(albanianDate("2026-05-21T10:00:00Z", "Europe/Tirane")).toBe("21 maj 2026");
  expect(albanianDate("2026-11-30T23:30:00Z", "Europe/Tirane")).toBe("1 dhjetor 2026");
  expect(albanianDate(null)).toBe("");
  expect(albanianDate("not a date")).toBe("");
});

it("writes a checked-at time as day.month.year, hour:minute in the business's timezone", () => {
  expect(shortDateTime("2026-12-05T21:14:30.677128+00:00", "Europe/Tirane")).toBe("05.12.2026, 22:14");
  expect(shortDateTime("2026-07-01T00:05:00Z", "Europe/Tirane")).toBe("01.07.2026, 02:05");
  expect(shortDateTime("2026-07-01T00:05:00Z", "Not/AZone")).toBe("");
  expect(shortDateTime("not a date", "UTC")).toBe("");
});
