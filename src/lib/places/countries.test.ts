import { describe, expect, it } from "vitest";
import { COUNTRY_CODES, countryName, countryOptions } from "./countries";

describe("countryOptions", () => {
  it("names every country once, the platform's countries first", () => {
    const list = countryOptions();
    expect(list.slice(0, 3).map(c => c.code)).toEqual(["AL", "XK", "MK"]);
    expect(new Set(list.map(c => c.code)).size).toBe(list.length);
    expect(list.length).toBe(COUNTRY_CODES.size);
    expect(list.every(c => c.name && c.name !== c.code)).toBe(true);
    expect(countryName("XK")).toBe("Kosovë");
    expect(countryName("ZZ")).toBeNull();
  });
});
