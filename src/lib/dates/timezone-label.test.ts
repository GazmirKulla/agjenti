import { expect, it } from "vitest";
import { timezoneLabel } from "./timezone-label";

it("names a timezone for the owner: in Albanian where the runtime can, else by its city", () => {
  expect(timezoneLabel("Europe/Tirane")).toMatch(/^Ora: (Shqipëri|Tirane)$/);
  expect(timezoneLabel("America/New_York")).toMatch(/^Ora: /);
  expect(timezoneLabel("Not/AZone")).toBe("Not/AZone");
  expect(timezoneLabel(null)).toBe("");
});
