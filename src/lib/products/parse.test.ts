import { describe, expect, it } from "vitest";
import { parseProductForm, shortenDescription } from "./parse";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(entries)) data.set(k, v);
  return data;
}

describe("parseProductForm", () => {
  it("accepts a full product payload", () => {
    const parsed = parseProductForm(
      form({
        name: "Bluzë",
        description: "Pambuk",
        sku: "BLZ-1",
        image_url: "https://cdn.example.com/a.jpg",
        price: "1800",
        currency: "all",
        is_active: "on",
      }),
    );
    expect(parsed).toMatchObject({
      name: "Bluzë",
      description: "Pambuk",
      sku: "BLZ-1",
      price: 1800,
      currency: "ALL",
      isActive: true,
    });
  });

  it("rejects invalid image urls and currency", () => {
    expect(
      parseProductForm(form({ name: "Aa", image_url: "ftp://x", price: "1" })),
    ).toMatchObject({ error: expect.stringContaining("http") });
    expect(
      parseProductForm(form({ name: "Aa", currency: "LEKE", price: "1" })),
    ).toMatchObject({ error: expect.stringContaining("Monedha") });
  });
});

describe("price modes and customer choices", () => {
  const fields = [{ key: "gjatesia", label: "Gjatësia", type: "select" as const, unit: "m", variant: true }];
  it("reads a range with its unit and refuses an upper price below the lower one", () => {
    expect(parseProductForm(form({ name: "Dërrasa", price_mode: "range", price: "70000", price_max: "80000", price_unit: "m³" })))
      .toMatchObject({ price: 70000, priceMode: "range", priceMax: 80000, priceUnit: "m³" });
    expect(parseProductForm(form({ name: "Dërrasa", price_mode: "range", price: "70000" }))).toMatchObject({ error: expect.stringContaining("deri") });
    expect(parseProductForm(form({ name: "Dërrasa", price_mode: "range", price: "9", price_max: "8" }))).toHaveProperty("error");
  });
  it("a price on request has no amount; a form without the mode keeps the stored one", () => {
    expect(parseProductForm(form({ name: "Binare", price_mode: "request", price: "500" }), { requirePrice: true }))
      .toMatchObject({ price: null, priceMode: "request", priceMax: null });
    expect(parseProductForm(form({ name: "Binare", price: "500" }))).toMatchObject({ priceMode: null });
  });
  it("keeps the values the customer chooses from as a list on the product", () => {
    const parsed = parseProductForm(form({ name: "Dërrasa", item_kind: "product", choices_gjatesia: "2; 3 m | 4;; 2" }), { fields });
    expect(parsed).toMatchObject({ attributes: { gjatesia: ["2", "3", "4"] } });
  });
});

describe("shortenDescription", () => {
  it("truncates long copy for the agent catalog", () => {
    expect(shortenDescription("a".repeat(130)).endsWith("…")).toBe(true);
    expect(shortenDescription("  shkurt  ")).toBe("shkurt");
  });
  it("changes whether the agent takes orders only when the form shows the switch", () => {
    const base = { name: "Libri", price: "790", currency: "ALL" };
    const kept = parseProductForm(form(base));
    expect("error" in kept ? null : kept.agentOrders).toBeNull();
    const off = parseProductForm(form({ ...base, agent_orders_shown: "1" }));
    expect("error" in off ? null : off.agentOrders).toBe(false);
    const on = parseProductForm(form({ ...base, agent_orders_shown: "1", agent_orders: "on" }));
    expect("error" in on ? null : on.agentOrders).toBe(true);
  });
  it("stores which customer questions the product uses only for the ones the owner ticks", () => {
    const fields = [{ key: "teksti", label: "Teksti në bluzë", type: "text" as const, ask: true }, { key: "pako", label: "Pako", type: "text" as const, ask: true }];
    const parsed = parseProductForm(form({ name: "Bluzë", price: "1500", currency: "ALL", item_kind: "product", ask_teksti: "on" }), { fields });
    expect("error" in parsed ? null : parsed.attributes).toEqual({ teksti: true });
  });
});

describe("Publiko / Ruaj si draft", () => {
  const form = (extra: Record<string, string>) => { const f = new FormData(); Object.entries({ name: "Puzzle", price: "10", currency: "ALL", ...extra }).forEach(([k, v]) => f.set(k, v)); return f; };
  it("publishing makes the product public and sold by the agent", () => {
    expect(parseProductForm(form({ save_mode: "publish" }))).toMatchObject({ isActive: true, agentOrders: true });
  });
  it("a draft is hidden and keeps the stored ordering setting", () => {
    expect(parseProductForm(form({ save_mode: "draft" }))).toMatchObject({ isActive: false, agentOrders: null });
  });
});

describe("the Publik switch", () => {
  const form = (extra: Record<string, string>) => { const f = new FormData(); Object.entries({ name: "Puzzle", price: "10", currency: "ALL", publish_switch: "1", ...extra }).forEach(([k, v]) => f.set(k, v)); return f; };
  it("on: public and sold by the agent", () => {
    expect(parseProductForm(form({ is_active: "on" }))).toMatchObject({ isActive: true, agentOrders: true });
  });
  it("off: a draft, keeping the stored ordering setting", () => {
    expect(parseProductForm(form({}))).toMatchObject({ isActive: false, agentOrders: null });
  });
});

describe("parseProductForm: prices in other currencies", () => {
  const priced = (others: [string, string][], extra: Record<string, string> = {}) => {
    const data = form({ name: "Byzylyk", price_mode: "fixed", price: "3500", currency: "ALL", other_prices_shown: "1", ...extra });
    for (const [code, amount] of others) { data.append("other_price_currency", code); data.append("other_price_amount", amount); }
    return parseProductForm(data);
  };

  it("keeps the business's own euro price beside the lek price, without converting", () => {
    expect(priced([["EUR", "30"]])).toMatchObject({ price: 3500, currency: "ALL", otherPrices: { EUR: 30 } });
  });

  it("removes every other price when the owner removed the rows", () => {
    expect(priced([])).toMatchObject({ otherPrices: {} });
  });

  it("leaves the stored other prices alone when the form does not carry them", () => {
    expect(parseProductForm(form({ name: "Byzylyk", price: "3500", currency: "ALL" }))).not.toHaveProperty("otherPrices");
  });

  it("refuses the main currency, a repeated currency and a missing amount", () => {
    expect(priced([["ALL", "3500"]])).toHaveProperty("error");
    expect(priced([["EUR", "30"], ["EUR", "31"]])).toHaveProperty("error");
    expect(priced([["EUR", ""]])).toHaveProperty("error");
  });

  it("applies only to a fixed price", () => {
    expect(priced([["EUR", "30"]], { price_mode: "from" })).toMatchObject({ otherPrices: {} });
  });
});

describe("the variant price choice in the form", () => {
  const base = { name: "Dërrasa", price: "1000", currency: "ALL" };
  it("keeps what is stored when the form does not show it, and reads each, range or automatic when it does", () => {
    expect(parseProductForm(form(base))).not.toHaveProperty("variantPriceDisplay");
    expect(parseProductForm(form({ ...base, variant_price_display_shown: "1", variant_price_display: "each" }))).toMatchObject({ variantPriceDisplay: "each" });
    expect(parseProductForm(form({ ...base, variant_price_display_shown: "1", variant_price_display: "range" }))).toMatchObject({ variantPriceDisplay: "range" });
    expect(parseProductForm(form({ ...base, variant_price_display_shown: "1", variant_price_display: "" }))).toMatchObject({ variantPriceDisplay: null });
    expect(parseProductForm(form({ ...base, variant_price_display_shown: "1", variant_price_display: "cheapest" }))).toMatchObject({ error: expect.any(String) });
  });
});
