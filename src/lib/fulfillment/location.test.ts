import { describe, expect, it } from "vitest";
import { describeFulfillment, fulfillmentConfigError, fulfillmentForAgent, locationZone, originError, quoteFulfillment, type FulfillmentConfig, type FulfillmentMethod } from "./model";

const id = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const method = (zones: Partial<FulfillmentMethod["zones"][number]>[], patch: Partial<FulfillmentMethod> = {}): FulfillmentMethod => ({
  id: id(1), kind: "courier", label: "Postë Elite", isActive: true, feeMode: "location", flatFee: null, freeAbove: null, eta: null, notes: null,
  customerFields: [{ key: "city", required: true }, { key: "address", required: true }], paymentIds: [],
  zones: zones.map((z, i) => ({ id: id(i + 2), label: `Zona ${i}`, fee: 0, eta: null, isFallback: false, ...z })), ...patch });
const config = (m: FulfillmentMethod, origin: string | null = "AL/tirane/tirane"): FulfillmentConfig => ({ methods: [m], payments: [], origin });

describe("a fee by destination", () => {
  const elite = method([{ area: "local", fee: 200 }, { area: "domestic", fee: 300 }, { area: "XK", fee: 700, otherFees: { EUR: 6 } }]);

  it("finds the zone of the customer's place from the business's city", () => {
    expect(locationZone(elite, "AL/tirane/tirane", "AL/tirane/kashar")?.area).toBe("local");
    expect(locationZone(elite, "AL/tirane/tirane", "AL/durres/ishem")?.area).toBe("domestic");
    expect(locationZone(elite, "AL/tirane/tirane", "XK/ferizaj")?.area).toBe("XK");
    expect(locationZone(elite, "AL/tirane/tirane", "MK/struge")).toBeNull();
    expect(locationZone(elite, null, "AL/durres/ishem")).toBeNull();
    const zone = locationZone(elite, "AL/tirane/tirane", "XK/ferizaj")!;
    expect(quoteFulfillment(elite, zone.id, 1000)).toBe(700);
    expect(quoteFulfillment(elite, zone.id, 30, "EUR")).toBe(6);
  });

  it("is valid with each area once, no fallback, and the customer's city required", () => {
    expect(fulfillmentConfigError(config(elite))).toBeNull();
    expect(fulfillmentConfigError(config(method([{ area: "local" }, { area: "local" }])))).toBe("invalid_zone");
    expect(fulfillmentConfigError(config(method([{ area: "local", isFallback: true }])))).toBe("invalid_zone");
    expect(fulfillmentConfigError(config(method([{ label: "Tiranë" }])))).toBe("invalid_zone");
    expect(fulfillmentConfigError(config(method([]))) ).toBe("fulfillment_zones_required");
    expect(fulfillmentConfigError(config(method([{ area: "local" }], { customerFields: [{ key: "city", required: false }] })))).toBe("location_city_required");
    expect(fulfillmentConfigError(config(method([{ area: "local" }], { feeMode: "zone" })))).toBe("invalid_zone");
  });

  it("needs the business's city, and areas that exist for its country", () => {
    expect(originError(config(elite), "AL/tirane/tirane")).toBeNull();
    expect(originError(config(elite), null)).toBe("origin_place_required");
    expect(originError(config(method([{ area: "AL" }])), "AL/tirane/tirane")).toBe("invalid_zone");
    expect(originError(config(method([{ area: "AL" }])), "XK/prishtine")).toBeNull();
  });

  it("is told to the agent by area, from the business's city, and to the owner in words", () => {
    const agent = fulfillmentForAgent(config(elite))!;
    expect(agent.methods[0]).toMatchObject({ zones: undefined, feeByDestination: { from: "Tiranë",
      areas: [{ area: "within_city", fee: 200 }, { area: "other_cities", fee: 300 }, { area: "Kosovë", fee: 700 }] } });
    expect(describeFulfillment(config(elite))).toContain("sipas vendit nga Tiranë: Brenda qytetit 200, Qytete të tjera 300, Kosovë 700");
  });
});
