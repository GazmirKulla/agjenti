import { expect, it } from "vitest";
import { timezoneLabel } from "./timezone-label";

it("names a timezone for the owner and keeps the identifier where there is no name", () => {
  expect(timezoneLabel("Europe/Tirane")).not.toBe("Europe/Tirane");
  expect(timezoneLabel("Europe/Tirane")).toMatch(/Shqipëri/);
  expect(timezoneLabel("Not/AZone")).toBe("Not/AZone");
  expect(timezoneLabel(null)).toBe("");
});
