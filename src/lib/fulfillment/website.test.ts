import { describe, expect, it } from "vitest";
import { readWebsiteFulfillment } from "./website";
import { describeFulfillment, fromWebsite, fulfillmentConfigError, fulfillmentForAgent, quoteFulfillment, type FulfillmentConfig, type WebsiteRate } from "./model";

const declared = {
  methods: [{ id: "courier-al", kind: "courier", label: "Dërgesë me korrier", eta: "1–2 ditë", fields: [{ key: "city", required: true }, { key: "address", required: true }], payments: ["cod"] },
    { id: "store", kind: "pickup", label: "Marrje në dyqan", fields: [], payments: ["cod", "bank"] }],
  payments: [{ id: "cod", kind: "cash_on_delivery", label: "Para në dorë" }, { id: "bank", kind: "bank_transfer", label: "Transfertë", instructions: "IBAN AL00" }],
};

describe("the delivery a website declares in its catalog", () => {
  it("keeps the website's ids, details and payments", () => {
    expect(readWebsiteFulfillment(declared)).toEqual({
      methods: [
        { externalId: "courier-al", kind: "courier", label: "Dërgesë me korrier", eta: "1–2 ditë", notes: null,
          customerFields: [{ key: "city", required: true }, { key: "address", required: true }], paymentIds: ["cod"], rates: [] },
        { externalId: "store", kind: "pickup", label: "Marrje në dyqan", eta: null, notes: null, customerFields: [], paymentIds: ["cod", "bank"], rates: [] }],
      payments: [{ externalId: "cod", kind: "cash_on_delivery", label: "Para në dorë", instructions: null },
        { externalId: "bank", kind: "bank_transfer", label: "Transfertë", instructions: "IBAN AL00" }],
    });
  });
  it("keeps the website's fees by destination, each place once", () => {
    const rates = [{ country: "AL", city: null, prices: { ALL: 300, EUR: 3 } }, { country: "AL", city: "Tiranë", prices: { ALL: 200 } },
      { country: "EUROPE", prices: { EUR: 8 } }, { country: "*", city: null, prices: { EUR: 8.5 } }];
    expect(readWebsiteFulfillment({ ...declared, methods: [{ ...declared.methods[0], rates }] })?.methods[0].rates).toEqual([
      { country: "AL", city: null, prices: { ALL: 300, EUR: 3 } }, { country: "AL", city: "Tiranë", prices: { ALL: 200 } },
      { country: "EUROPE", city: null, prices: { EUR: 8 } }, { country: "*", city: null, prices: { EUR: 8.5 } }]);
  });
  it("a catalog without delivery, or with no methods, declares none", () => {
    expect(readWebsiteFulfillment(undefined)).toBeNull();
    expect(readWebsiteFulfillment(null)).toBeNull();
    expect(readWebsiteFulfillment({ methods: [], payments: [] })).toBeNull();
  });
  it("refuses a broken declaration whole", () => {
    const broken = [
      "fulfillment", [], { methods: "x" },
      { ...declared, methods: [{ ...declared.methods[0], payments: ["missing"] }] },
      { ...declared, methods: [{ ...declared.methods[0], kind: "drone" }] },
      { ...declared, methods: [{ ...declared.methods[0], fields: [{ key: "vat", required: true }] }] },
      { ...declared, methods: [{ ...declared.methods[0], fields: [{ key: "city" }] }] },
      { ...declared, methods: [{ ...declared.methods[0], id: "has space" }] },
      { ...declared, methods: [declared.methods[0], { ...declared.methods[1], id: "COURIER-AL" }] },
      { ...declared, methods: [declared.methods[0], { ...declared.methods[1], label: "Dërgesë me korrier" }] },
      { ...declared, payments: [{ ...declared.payments[0], kind: "crypto" }, declared.payments[1]] },
      ...[{}, { country: "Shqipëri", prices: { ALL: 1 } }, { country: "AL", prices: {} }, { country: "AL", prices: { lek: 1 } },
        { country: "AL", prices: { ALL: -1 } }, { country: "EUROPE", city: "Romë", prices: { EUR: 1 } }].map(rate =>
        ({ ...declared, methods: [{ ...declared.methods[0], rates: [rate] }] })),
      { ...declared, methods: [{ ...declared.methods[0], rates: "x" }] },
      { ...declared, methods: [{ ...declared.methods[0], rates: [{ country: "XK", prices: { EUR: 5 } }, { country: "XK", city: null, prices: { EUR: 6 } }] }] },
      { ...declared, methods: Array.from({ length: 11 }, (_, i) => ({ ...declared.methods[1], id: `m${i}`, label: `M${i}`, payments: [] })) },
    ];
    for (const raw of broken) expect(() => readWebsiteFulfillment(raw), JSON.stringify(raw).slice(0, 80)).toThrow("invalid_website_fulfillment");
  });
});

describe("a method the website prices", () => {
  const config: FulfillmentConfig = {
    payments: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", kind: "cash_on_delivery", label: "Para në dorë", instructions: null, isActive: true, externalId: "cod" }],
    methods: [{ id: "bbbbbbbb-0000-4000-8000-000000000001", kind: "courier", label: "Korrier", isActive: true, feeMode: "external", flatFee: null, freeAbove: null,
      eta: null, notes: null, customerFields: [], zones: [], paymentIds: ["aaaaaaaa-0000-4000-8000-000000000001"], externalId: "courier-al" }],
  };
  it("has no fee of its own: the Agent says the website computes it", () => {
    expect(quoteFulfillment(config.methods[0], null, 1000)).toBeNull();
    expect(fulfillmentForAgent(config)?.methods[0]).toMatchObject({ fee: null, feeComputedByWebsite: true });
    expect(describeFulfillment(config)).toContain("tarifa nga webi");
    expect(fulfillmentForAgent(config)?.methods[0]).not.toHaveProperty("websiteFees");
  });
  it("tells the website's fees by destination before the order, in its currencies", () => {
    const websiteRates: WebsiteRate[] = [
      { country: "AL", city: "Tiranë", prices: { ALL: 200, EUR: 2 } }, { country: "XK", city: null, prices: { ALL: 500, EUR: 5 } },
      { country: "EUROPE", city: null, prices: { EUR: 8 } }, { country: "*", city: null, prices: { EUR: 8 } }];
    const priced: FulfillmentConfig = { ...config, methods: [{ ...config.methods[0], websiteRates }] };
    expect(fulfillmentForAgent(priced)?.methods[0]).toMatchObject({ fee: null, feeComputedByWebsite: true, websiteFees: [
      { place: "city", country: "Shqipëri", city: "Tiranë", prices: { ALL: 200, EUR: 2 } },
      { place: "country", country: "Kosovë", prices: { ALL: 500, EUR: 5 } },
      { place: "europe", prices: { EUR: 8 } }, { place: "anywhere_else", prices: { EUR: 8 } }] });
  });
  it("marks the configuration as the website's, which the owner cannot save", () => {
    expect(fromWebsite(config)).toBe(true);
    expect(fromWebsite({ ...config, methods: config.methods.map(({ externalId: _, ...m }) => ({ ...m, feeMode: "none" as const })), payments: [{ ...config.payments[0], externalId: undefined }] })).toBe(false);
    expect(fulfillmentConfigError(config)).toBe("invalid_fulfillment_method");
  });
});

describe("orders that go to the website", () => {
  it("offer only the website's methods and payments; the Agent's own are kept but not offered", async () => {
    const { forWebsiteOrders } = await import("./model");
    const own = { id: "own", kind: "pickup" as const, label: "Marrje në dyqan", isActive: true, feeMode: "none" as const, flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [], zones: [], paymentIds: ["cash", "web-cod"] };
    const web = { ...own, id: "web", label: "Korrier", kind: "courier" as const, feeMode: "external" as const, externalId: "courier-al", paymentIds: ["web-cod", "cash"] };
    const config = { methods: [own, web], payments: [
      { id: "cash", kind: "cash_on_delivery" as const, label: "Cash", instructions: null, isActive: true },
      { id: "web-cod", kind: "cash_on_delivery" as const, label: "Para në dorë", instructions: null, isActive: true, externalId: "cod" }] };
    const offered = forWebsiteOrders(config);
    expect(offered.methods.map(m => m.id)).toEqual(["web"]);
    expect(offered.methods[0].paymentIds).toEqual(["web-cod"]);
    expect(offered.payments.map(p => p.id)).toEqual(["web-cod"]);
    expect(forWebsiteOrders({ methods: [own], payments: [config.payments[0]] })).toEqual({ methods: [], payments: [] });
  });
});
