import { expect, it } from "vitest";
import { albanianDate } from "./albanian-date";

it("writes the month in Albanian whatever the browser knows, in the given timezone", () => {
  expect(albanianDate("2026-05-21T10:00:00Z", "Europe/Tirane")).toBe("21 maj 2026");
  expect(albanianDate("2026-11-30T23:30:00Z", "Europe/Tirane")).toBe("1 dhjetor 2026");
  expect(albanianDate(null)).toBe("");
  expect(albanianDate("not a date")).toBe("");
});
