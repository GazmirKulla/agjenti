import { beforeEach, describe, expect, it, vi } from "vitest";

// An order's parcel at Elite Post: prepared from the saved order, the cash to collect from its payment, created once,
// and an attempt without a clear answer left for staff instead of being sent again.
const m = vi.hoisted(() => ({
  order: null as Record<string, unknown> | null, shipment: null as Record<string, unknown> | null,
  rpc: vi.fn(), create: vi.fn(), setStatus: vi.fn(), courier: { accountId: "acc", auth: { accountId: "acc", mode: "token", token: "t" }, settings: { weight: 1.5, canOpen: true } } as unknown,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "order", "limit", "or", "update", "upsert"]) chain[name] = () => chain;
    chain.maybeSingle = async () => ({ data: table === "orders" ? m.order : m.shipment, error: null });
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
    return chain;
  },
  rpc: m.rpc,
}) }));
vi.mock("./accounts", () => ({ loadCourierAuth: async () => m.courier }));
vi.mock("./elite-post", async original => ({ ...await original<object>(), createElitePostPackage: m.create, setElitePostStatus: m.setStatus }));
import { ElitePostError } from "./elite-post";
import { createShipment, prepareShipment } from "./shipments";

const order = (extra: Record<string, unknown> = {}) => ({ id: "order-1", order_number: 1003, status: "confirmed", external_system: null, currency: "ALL", total_amount: 2700,
  payment: { kind: "cash_on_delivery" }, delivery: { city: "Tiranë", address: "Rr. 1", note: "Pas orës 5" }, fulfillment: { kind: "courier" },
  customer: { name: "Ana", phone: "0691112222" }, customers: { display_name: "Ana K", phone: null },
  order_items: [{ quantity: 2, products: { name: "Puzzle" } }, { quantity: 1, products: { name: "Libër" } }], updated_at: "2026-12-04T09:00:00Z", ...extra });

beforeEach(() => { m.order = order(); m.shipment = null; m.rpc.mockReset(); m.create.mockReset(); m.setStatus.mockReset(); });

describe("preparing a parcel", () => {
  it("takes the recipient and address from the order and collects the total when paid on delivery", async () => {
    const prepared = await prepareShipment("b", { orderNumber: "#1003" });
    expect(prepared.cod).toBe(2700);
    expect(prepared.package).toMatchObject({ consignee_full_name: "Ana", consignee_cell_phone: "0691112222", consignee_address: "Rr. 1", consignee_zone_name: "Tiranë",
      consignee_has_payment: true, consignee_payment_amount: 2700, consignee_payment_currency_id: 1, weight: 1.5, quantity: 3, invoice_number: "1003", description: "Puzzle, Libër", r_notes: "Pas orës 5" });
  });

  it("collects nothing when paid otherwise, and asks for the amount when the order has no payment", async () => {
    m.order = order({ payment: { kind: "bank_transfer" } });
    expect((await prepareShipment("b", { orderNumber: 1003 })).package.consignee_has_payment).toBe(false);
    m.order = order({ payment: null });
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("shkruaj sa mbledh korrieri");
    expect((await prepareShipment("b", { orderNumber: 1003, cashOnDelivery: "1500" })).cod).toBe(1500);
  });

  it("refuses orders on the website, not by courier, without an address, already shipped or unsettled", async () => {
    m.order = order({ external_system: "external" });
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("webi i biznesit");
    m.order = order({ fulfillment: { kind: "pickup" } });
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("nuk dërgohet me korrier");
    m.order = order({ delivery: { city: "Tiranë" }, customer: { name: "Ana", phone: "069" } });
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("adresa");
    m.order = order();
    m.shipment = { state: "created", updated_at: "2026-12-04T09:00:00Z", tracking_code: "EP1" };
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("EP1");
    m.shipment = { state: "sending", updated_at: "2026-01-01T00:00:00Z", tracking_code: null };
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("Kontrolloje te Elite Post");
    m.courier = null;
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("nuk ka lidhur Elite Post");
    m.courier = { accountId: "acc", auth: { accountId: "acc", mode: "token", token: "t" }, settings: { weight: 1.5, canOpen: true } };
  });
});

describe("creating the parcel", () => {
  const begin = () => m.rpc.mockImplementation(async (name: string) => name === "begin_order_shipment" ? { data: { id: "ship-1", replay: false }, error: null } : { data: true, error: null });

  it("keeps the tracking code and marks the parcel ready for pick-up", async () => {
    begin();
    m.create.mockResolvedValue({ trackingCode: "EP9", trackingUrl: null, statusId: 1, statusLabel: "U krijua" });
    const outcome = await createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "req");
    expect(outcome).toMatchObject({ state: "created", trackingCode: "EP9" });
    expect(m.rpc).toHaveBeenCalledWith("finish_order_shipment", expect.objectContaining({ p_state: "created", p_tracking: "EP9", p_request: "req" }));
    expect(m.setStatus).toHaveBeenCalledWith(expect.anything(), "EP9", 14, "Gati për pick up");
  });

  it("a clear refusal frees the order; no clear answer leaves it uncertain and is not presented as success", async () => {
    begin();
    m.create.mockRejectedValueOnce(new ElitePostError("Telefoni është i pavlefshëm", 422, false));
    await expect(createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "req")).rejects.toThrow("Telefoni është i pavlefshëm");
    expect(m.rpc).toHaveBeenLastCalledWith("finish_order_shipment", expect.objectContaining({ p_state: "failed" }));
    m.create.mockRejectedValueOnce(new ElitePostError("Elite Post nuk u përgjigj në kohë.", null, true));
    const outcome = await createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "req2");
    expect(outcome.state).toBe("uncertain");
    expect(outcome.message).toContain("Mos e ridërgo");
    expect(m.rpc).toHaveBeenLastCalledWith("finish_order_shipment", expect.objectContaining({ p_state: "uncertain" }));
  });

  it("the database's refusal stops before Elite Post is called", async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: "shipment_exists" } });
    await expect(createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "req")).rejects.toThrow("e ka tashmë");
    expect(m.create).not.toHaveBeenCalled();
  });
});
