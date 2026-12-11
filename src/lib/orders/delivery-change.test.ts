import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FulfillmentConfig } from "@/lib/fulfillment/model";

// The Assistant's change of an order's delivery: the configured method, zone and payment by label or id, the details
// kept from the order unless changed, and the fee and total the database will compute shown before confirmation.
const m = vi.hoisted(() => ({ order: null as Record<string, unknown> | null, config: null as unknown, website: null as string | null, amend: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: m.order, error: null }) };
  return chain;
} }) }));
vi.mock("@/lib/fulfillment/config", async original => ({ ...await original<object>(), readFulfillmentConfig: async () => m.config,
  readOfferedFulfillment: async () => ({ config: m.config, website: m.website }) }));
vi.mock("./amend", async original => ({ ...await original<object>(), amendOrder: m.amend }));
import { applyDeliveryChange, prepareDeliveryChange } from "./delivery-change";
import { readDeliveryChoice } from "./amend";

const cash = "aaaaaaaa-0000-4000-8000-000000000001", bank = "aaaaaaaa-0000-4000-8000-000000000002";
const courier = "bbbbbbbb-0000-4000-8000-000000000001", pickup = "bbbbbbbb-0000-4000-8000-000000000002";
const tirana = "cccccccc-0000-4000-8000-000000000001", other = "cccccccc-0000-4000-8000-000000000002";
const config: FulfillmentConfig = {
  payments: [{ id: cash, kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, isActive: true },
    { id: bank, kind: "bank_transfer", label: "Transfertë", instructions: null, isActive: true }],
  methods: [
    { id: courier, kind: "courier", label: "Postë Elite", isActive: true, feeMode: "zone", flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [{ key: "city", required: true }, { key: "address", required: true }],
      zones: [{ id: tirana, label: "Tiranë", fee: 200, eta: null, isFallback: false }, { id: other, label: "Të tjera", fee: 300, eta: null, isFallback: true }],
      paymentIds: [cash, bank] },
    { id: pickup, kind: "pickup", label: "Marrje në dyqan", isActive: true, feeMode: "none", flatFee: null, freeAbove: null, eta: null, notes: null,
      customerFields: [], zones: [], paymentIds: [cash] },
  ],
};
const order = (extra: Record<string, unknown> = {}) => ({ id: "order-1", order_number: 1003, status: "confirmed", currency: "ALL", total_amount: 2700, items_amount: 2500,
  fulfillment_fee: 200, fulfillment: { method_id: courier, zone_id: tirana, label: "Postë Elite", zone: "Tiranë" }, delivery: { city: "Tiranë", address: "Rr. 1" },
  payment: { method_id: cash, label: "Cash në dorëzim" }, customer: { name: "Ana", city: "Tiranë", address: "Rr. 1" }, updated_at: "2026-12-03T10:00:00Z", ...extra });

beforeEach(() => { m.order = order(); m.config = config; m.website = null; m.amend.mockReset(); });

describe("changing an order's delivery", () => {
  it("refuses while the orders go to the website, which delivers them", async () => {
    m.website = "zana.example";
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, zone: "Tiranë" })).rejects.toThrow("zana.example");
  });
  it("moves an order to another zone: keeps its address and payment, and previews the new fee and total", async () => {
    const prepared = await prepareDeliveryChange("b", { orderNumber: "#1003", zone: "të tjera", fields: { city: "Durrës" } });
    expect(prepared.choice).toEqual({ methodId: courier, zoneId: other, paymentId: cash, fields: { city: "Durrës", address: "Rr. 1" } });
    expect(prepared.lines.slice(1)).toEqual([{ label: "Tarifa e dërgesës", before: "200 ALL", after: "300 ALL" }, { label: "Totali", before: "2700 ALL", after: "2800 ALL" }]);
  });

  it("switches to pickup: no address, the single payment implied, no fee", async () => {
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, method: "Marrje në dyqan" });
    expect(prepared.choice).toEqual({ methodId: pickup, zoneId: null, paymentId: cash, fields: {} });
    expect(prepared.lines.at(-1)).toEqual({ label: "Totali", before: "2700 ALL", after: "2500 ALL" });
  });

  it("gives an order placed before delivery was configured its first delivery from its customer's address", async () => {
    m.order = order({ fulfillment: null, delivery: null, payment: null, fulfillment_fee: null, items_amount: null, total_amount: 2500 });
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, method: "Postë Elite", zone: "Tiranë", payment: "Transfertë" });
    expect(prepared.choice.fields).toEqual({ city: "Tiranë", address: "Rr. 1" });
    expect(prepared.lines.at(-1)?.after).toBe("2700 ALL");
  });

  it("names the configured options when one is not among them, and refuses what changes nothing", async () => {
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, method: "DHL" })).rejects.toThrow("Postë Elite, Marrje në dyqan");
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, zone: "Shkodër" })).rejects.toThrow("Tiranë, Të tjera");
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, zone: "Tiranë" })).rejects.toThrow("tashmë");
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, fields: { vat: "1" } })).rejects.toThrow("Fushat e dorëzimit");
    m.config = { methods: [], payments: [] };
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, method: "Postë Elite" })).rejects.toThrow("nuk ka mënyra");
  });

  it("refuses an order whose sending is unverified, and a change prepared before the order or the fees changed", async () => {
    m.order = order({ status: "pending_reconciliation" });
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, method: "Marrje në dyqan" })).rejects.toThrow("nuk është verifikuar");
    m.order = order();
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, zone: "Të tjera" });
    m.config = { ...config, methods: [{ ...config.methods[0], zones: [config.methods[0].zones[0], { ...config.methods[0].zones[1], fee: 400 }] }, config.methods[1]] };
    await expect(applyDeliveryChange("b", "u", prepared, "dddddddd-0000-4000-8000-000000000001")).rejects.toThrow("ndryshuan");
    expect(m.amend).not.toHaveBeenCalled();
  });

  it("applies once through the order-change writer, with the request id as the change id", async () => {
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, zone: "Të tjera" });
    m.amend.mockResolvedValue({ ok: true, change: { external: false } });
    const result = await applyDeliveryChange("b", "u", prepared, "dddddddd-0000-4000-8000-000000000001");
    expect(m.amend).toHaveBeenCalledWith({ businessId: "b", userId: "u", orderId: "order-1", changeId: "dddddddd-0000-4000-8000-000000000001", changes: { fulfillment: prepared.choice } });
    expect(result.message).toContain("#1003");
  });
});

describe("a delivery choice in an order change", () => {
  it("accepts configured ids and the catalog's delivery fields only", () => {
    expect(readDeliveryChoice({ methodId: courier, zoneId: tirana, fields: { city: "Tiranë" } })).toEqual({ methodId: courier, zoneId: tirana, paymentId: null, fields: { city: "Tiranë" } });
    expect(readDeliveryChoice({ methodId: "Postë" })).toBeNull();
    expect(readDeliveryChoice({ methodId: courier, fee: 0 })).toBeNull();
    expect(readDeliveryChoice({ methodId: courier, fields: { vat: "1" } })).toBeNull();
  });
});

describe("changing the delivery of an order priced by destination", () => {
  const local = "dddddddd-0000-4000-8000-000000000001", domestic = "dddddddd-0000-4000-8000-000000000002";
  const located: FulfillmentConfig = { origin: "AL/tirane/tirane", payments: config.payments, methods: [{ ...config.methods[0], feeMode: "location",
    zones: [{ id: local, label: "Brenda qytetit", fee: 200, eta: null, isFallback: false, area: "local" },
      { id: domestic, label: "Qytete të tjera", fee: 300, eta: null, isFallback: false, area: "domestic" }] }] };
  beforeEach(() => {
    m.config = located;
    m.order = order({ fulfillment: { method_id: courier, zone_id: local, label: "Postë Elite", zone: "Brenda qytetit", area: "local" },
      delivery: { city: "Kashar, Tiranë", address: "Rr. 1", place: { id: "AL/tirane/kashar", name: "Kashar", municipality: "Tiranë", country: "AL" } } });
  });

  it("finds the zone from the place the change names, and keeps the place with the choice", async () => {
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, fields: { city: "ishem" } });
    expect(prepared.choice).toEqual({ methodId: courier, zoneId: domestic, paymentId: cash, fields: { city: "Ishëm, Durrës", address: "Rr. 1" },
      place: { id: "AL/durres/ishem", name: "Ishëm", municipality: "Durrës", country: "AL" } });
    expect(prepared.lines[1]).toEqual({ label: "Tarifa e dërgesës", before: "200 ALL", after: "300 ALL" });
  });

  it("keeps the order's own place when the change does not name one", async () => {
    const prepared = await prepareDeliveryChange("b", { orderNumber: 1003, payment: "Transfertë" });
    expect(prepared.choice).toMatchObject({ zoneId: local, paymentId: bank, place: { id: "AL/tirane/kashar" } });
  });

  it("asks which place when a name is in several municipalities, and refuses a place without a fee", async () => {
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, fields: { city: "Fierzë" } })).rejects.toThrow("disa vende");
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, fields: { city: "Paris" } })).rejects.toThrow("sipas qytetit");
    await expect(prepareDeliveryChange("b", { orderNumber: 1003, fields: { city: "Prishtinë" } })).rejects.toThrow("nuk ka tarifë për Prishtinë, Kosovë");
  });
});
