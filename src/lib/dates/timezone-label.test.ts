import { expect, it } from "vitest";
import { timezoneLabel } from "./timezone-label";

it("names a timezone by its city, the same on the server and in every browser", () => {
  expect(timezoneLabel("Europe/Tirane")).toBe("Ora: Tirane");
  expect(timezoneLabel("America/New_York")).toBe("Ora: New York");
  expect(timezoneLabel("Not/AZone")).toBe("Not/AZone");
  expect(timezoneLabel(null)).toBe("");
});
