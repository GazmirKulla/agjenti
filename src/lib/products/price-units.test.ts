import { expect, it } from "vitest";
import { priceUnitChoice } from "./price-units";
it("no unit is an article, a listed measure is itself, anything else is the owner's own", () => {
  expect([null, "", "  ", "m³", " kg ", "karton", "Cope"].map(priceUnitChoice)).toEqual(["article", "article", "article", "m³", "kg", "other", "other"]);
});
