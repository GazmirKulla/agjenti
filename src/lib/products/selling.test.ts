import { describe, expect, it } from "vitest";
import { effectiveSelling, parseSelling, readProductSelling, readSelling, sellingText } from "./selling";

describe("how a product is sold", () => {
  const business = { primary: "chat" as const, secondary: "website" as const, link: "https://dyqani.test/" };
  it("follows the business, unless the product has its own way; its own link wins", () => {
    expect(effectiveSelling(null, business)).toEqual(business);
    expect(effectiveSelling({ primary: null, secondary: null, link: "https://dyqani.test/p1" }, business)).toEqual({ ...business, link: "https://dyqani.test/p1" });
    expect(effectiveSelling({ primary: "shop", secondary: null, link: null }, business)).toMatchObject({ primary: "shop", secondary: null });
    expect(effectiveSelling({ primary: null, secondary: null, link: "https://dyqani.test/p1" }, null)).toBeNull();
    expect(effectiveSelling(null, null)).toBeNull();
  });
  it("takes one primary way and another one at most", () => {
    expect(parseSelling({ primary: "website", secondary: "chat", link: " https://dyqani.test/p " }, "business")).toEqual({ selling: { primary: "website", secondary: "chat", link: "https://dyqani.test/p" } });
    expect(parseSelling({ primary: "", secondary: "", link: "" }, "business")).toEqual({ selling: null });
    expect(parseSelling({ primary: "", link: "https://dyqani.test/p" }, "product")).toEqual({ selling: { primary: null, secondary: null, link: "https://dyqani.test/p" } });
    expect(parseSelling({ primary: "shop", link: "https://dyqani.test/p" }, "product")).toEqual({ selling: { primary: "shop", secondary: null, link: null } });
    for (const wrong of [{ primary: "chat", secondary: "chat" }, { secondary: "chat" }, { primary: "fax" }, { primary: "website", link: "http://dyqani.test" }, { primary: "website", link: "javascript:alert(1)" }])
      expect(parseSelling(wrong, "business"), JSON.stringify(wrong)).toHaveProperty("error");
  });
  it("reads nothing from a value it does not know", () => {
    for (const raw of [null, "chat", [], { primary: "fax" }, {}]) expect(readSelling(raw)).toBeNull();
    expect(readSelling({ link: "https://dyqani.test" })).toBeNull();
    expect(readProductSelling({ primary: "quote", secondary: "quote", link: null })).toEqual({ primary: "quote", secondary: null, link: null });
    expect(sellingText({ primary: "chat", secondary: "website" })).toBe("Në bisedë, edhe te faqja");
  });
});
