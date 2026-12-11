import { beforeEach, describe, expect, it, vi } from "vitest";

// An order's parcel at the business's courier (Elite Post, Express 24): prepared from the saved order, the cash to collect from its payment, created once,
// and an attempt without a clear answer left for staff instead of being sent again.
const m = vi.hoisted(() => ({
  order: null as Record<string, unknown> | null, shipment: null as Record<string, unknown> | null,
  rpc: vi.fn(), create: vi.fn(), setStatus: vi.fn(), add: vi.fn(), cities: vi.fn(), cancel: vi.fn(), status: vi.fn(), updates: [] as unknown[], deletes: [] as string[][], accounts: [] as unknown[], guards: [] as string[], open: [] as unknown[],
  courier: { accountId: "acc", provider: "elite_post", auth: { accountId: "acc", mode: "token", token: "t" }, settings: { weight: 1.5, canOpen: true, fragile: false } } as unknown,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    const filters: string[] = [];
    for (const name of ["select", "in", "order", "limit", "upsert", "insert", "not", "gte"]) chain[name] = () => chain;
    chain.eq = (column: string, value: unknown) => { filters.push(`${column}=${value}`); return chain; };
    chain.is = (column: string, value: unknown) => { filters.push(`${column} is ${value}`); return chain; };
    chain.delete = () => { m.deletes.push(filters); return chain; };
    chain.or = (filter: string) => { m.guards.push(filter); return chain; };
    chain.update = (values: unknown) => { m.updates.push(values); return chain; };
    chain.maybeSingle = async () => ({ data: table === "orders" ? m.order : m.shipment, error: null });
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: table === "order_shipments" ? m.open : [], error: null });
    return chain;
  },
  rpc: m.rpc,
}) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: async () => undefined }));
vi.mock("./accounts", async original => ({ ...await original<object>(), loadCourierAuth: async () => m.courier, readCourierAccounts: async () => m.accounts }));
vi.mock("./elite-post", async original => ({ ...await original<object>(), createElitePostPackage: m.create, setElitePostStatus: m.setStatus }));
vi.mock("./express24", async original => ({ ...await original<object>(), createExpress24Package: m.add, readExpress24Cities: m.cities, cancelExpress24Package: m.cancel, readExpress24Status: m.status }));
import { ElitePostError } from "./elite-post";
import { Express24Error } from "./express24";
import { cancelShipment, createShipment, matchCity, prepareShipment, refreshOpenShipments, refreshShipment, shipmentReady } from "./shipments";

const elitePost = () => ({ accountId: "acc", provider: "elite_post", auth: { accountId: "acc", mode: "token", token: "t" }, settings: { weight: 1.5, canOpen: true, fragile: false } });
const express24 = (id = "x24") => ({ accountId: id, provider: "express24", auth: { accountId: id, keyId: "e24_example_01", secret: "s" }, settings: { weight: 2, canOpen: false, fragile: true } });

const order = (extra: Record<string, unknown> = {}) => ({ id: "order-1", order_number: 1003, status: "confirmed", external_system: null, currency: "ALL", total_amount: 2700,
  payment: { kind: "cash_on_delivery" }, delivery: { city: "Tiranë", address: "Rr. 1", note: "Pas orës 5" }, fulfillment: { kind: "courier" },
  customer: { name: "Ana", phone: "0691112222" }, customers: { display_name: "Ana K", phone: null },
  order_items: [{ quantity: 2, products: { name: "Puzzle" } }, { quantity: 1, products: { name: "Libër" } }], updated_at: "2026-12-04T09:00:00Z", ...extra });

beforeEach(() => {
  m.order = order(); m.shipment = null; m.courier = elitePost(); m.accounts = [];
  for (const fn of [m.rpc, m.create, m.setStatus, m.add, m.cities, m.cancel, m.status]) fn.mockReset();
  m.updates = []; m.deletes = []; m.guards = []; m.open = [];
  m.cities.mockImplementation(async (_auth: unknown, country: string) => country === "Kosovë" ? [{ id: 71, name: "Prishtinë" }] : [{ id: 2, name: "Durrës" }, { id: 1, name: "Tirane" }, { id: 9, name: "Vlorë" }]);
});

describe("preparing a parcel", () => {
  it("takes the recipient and address from the order and collects the total when paid on delivery", async () => {
    const prepared = await prepareShipment("b", { orderNumber: "#1003" });
    expect(prepared.cod).toBe(2700);
    expect(prepared.package).toMatchObject({ consignee_full_name: "Ana", consignee_cell_phone: "0691112222", consignee_address: "Rr. 1", consignee_zone_name: "Tiranë",
      consignee_has_payment: true, consignee_payment_amount: 2700, consignee_payment_currency_id: 1, weight: 1.5, quantity: 3, invoice_number: "1003", description: "Puzzle, Libër", r_notes: "Pas orës 5" });
  });

  it("gives Elite Post the place's own name as its zone when the order was priced by destination", async () => {
    m.order = order({ delivery: { city: "Kashar, Tiranë", address: "Rr. 1", place: { id: "AL/tirane/kashar", name: "Kashar", municipality: "Tiranë", country: "AL" } } });
    expect((await prepareShipment("b", { orderNumber: 1003 })).package).toMatchObject({ consignee_zone_name: "Kashar" });
  });

  it("collects nothing when paid otherwise, and asks for the amount when the order has no payment", async () => {
    m.order = order({ payment: { kind: "bank_transfer" } });
    expect((await prepareShipment("b", { orderNumber: 1003 })).package).toMatchObject({ consignee_has_payment: false });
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
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("nuk ka lidhur një korrier");
    await expect(prepareShipment("b", { orderNumber: 1003, courier: "express24" })).rejects.toThrow("nuk ka lidhur Express 24");
  });

  it("asks which courier when both are connected and none is named", async () => {
    m.courier = null;
    m.accounts = [{ provider: "elite_post" }, { provider: "express24" }];
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("Zgjidh korrierin: Elite Post ose Express 24");
    await expect(prepareShipment("b", { orderNumber: 1003, courier: "dhl" })).rejects.toThrow("Korrieri nuk njihet");
  });
});

describe("an Express 24 parcel", () => {
  it("takes the order's city in Express 24's spelling, addressed by its ids, with the account's defaults", async () => {
    m.courier = express24();
    const prepared = await prepareShipment("b", { orderNumber: 1003, courier: "express24" });
    expect(prepared).toMatchObject({ provider: "express24", country: "Shqipëri", city: "Tirane", cod: 2700 });
    expect(prepared.package).toEqual({ recipient: { name: "Ana", phone: "0691112222", address: "Rr. 1" }, destination: { country_id: 1, city_id: 1 },
      package: { weight: "2", value: { amount: "2700", currency: "L" }, can_open: false, fragile: true, express: false, exchange: false }, notes: "Pas orës 5 · Puzzle, Libër" });
    expect(shipmentReady(prepared)).toBe(true);
  });

  it("sends to Kosovo in euro, and waits for a choice when the order's country is not named as Express 24 names it", async () => {
    m.courier = express24("x24-k");
    m.order = order({ currency: "EUR", total_amount: 25, delivery: { city: "Prishtinë", country: "kosove", address: "Rr. 1" } });
    const prepared = await prepareShipment("b", { orderNumber: 1003 });
    expect(prepared).toMatchObject({ country: "Kosovë", city: "Prishtinë" });
    expect(prepared.package).toMatchObject({ destination: { country_id: 2, city_id: 71 }, package: { value: { amount: "25", currency: "EUR" } } });
    m.order = order({ currency: "EUR", total_amount: 25, delivery: { city: "Prishtinë", country: "XK", address: "Rr. 1" } });
    const waiting = await prepareShipment("b", { orderNumber: 1003 });
    expect(waiting).toMatchObject({ country: null, city: null, orderCountry: "XK" });
    expect(shipmentReady(waiting)).toBe(false);
    expect((await prepareShipment("b", { orderNumber: 1003, country: "Kosovë" })).package).toMatchObject({ destination: { country_id: 2, city_id: 71 } });
    await expect(prepareShipment("b", { orderNumber: 1003, country: "Greqi" })).rejects.toThrow("vetëm në: Shqipëri, Kosovë, Maqedoni");
  });

  it("takes the country and city from the order's place: its unit, else its municipality, as Express 24 names it", async () => {
    m.courier = express24("x24-p");
    m.order = order({ delivery: { city: "Dajt, Tiranë", address: "Rr. 1", place: { id: "AL/tirane/dajt", name: "Dajt", municipality: "Tiranë", country: "AL" } } });
    expect(await prepareShipment("b", { orderNumber: 1003 })).toMatchObject({ country: "Shqipëri", city: "Tirane" });
    m.order = order({ currency: "EUR", total_amount: 25, delivery: { city: "Prishtinë, Kosovë", address: "Rr. 1", place: { id: "XK/prishtine", name: "Prishtinë", municipality: "Prishtinë", country: "XK" } } });
    expect(await prepareShipment("b", { orderNumber: 1003 })).toMatchObject({ country: "Kosovë", city: "Prishtinë" });
  });

  it("waits for a city when the order's is not on Express 24's list, and refuses one that is not", async () => {
    m.courier = express24("x24-b");
    m.order = order({ delivery: { city: "Fushë-Krujë", address: "Rr. 1" } });
    const prepared = await prepareShipment("b", { orderNumber: 1003 });
    expect(shipmentReady(prepared)).toBe(false);
    expect(prepared.lines.find(l => l.label === "Adresa")?.value).toContain("zgjidh qytetin");
    await expect(createShipment("b", "u", prepared, "req")).rejects.toThrow("Zgjidh shtetin dhe qytetin");
    expect(m.rpc).not.toHaveBeenCalled();
    expect((await prepareShipment("b", { orderNumber: 1003, city: "durres" })).package).toMatchObject({ destination: { country_id: 1, city_id: 2 } });
    await expect(prepareShipment("b", { orderNumber: 1003, city: "Paris" })).rejects.toThrow("nuk është në listën");
  });

  it("collects cash only in lek or euro", async () => {
    m.courier = express24("x24-c");
    m.order = order({ currency: "USD" });
    await expect(prepareShipment("b", { orderNumber: 1003 })).rejects.toThrow("lekë (ALL) ose euro (EUR)");
    m.order = order({ currency: "USD", payment: { kind: "bank_transfer" } });
    expect((await prepareShipment("b", { orderNumber: 1003 })).cod).toBe(0);
    m.order = order({ currency: "EUR" });
    expect((await prepareShipment("b", { orderNumber: 1003 })).package).toMatchObject({ package: { value: { amount: "2700", currency: "EUR" } } });
  });

  it("is created once, without Elite Post's pick-up status; an answer without a code stays uncertain", async () => {
    m.courier = express24("x24-d");
    m.rpc.mockImplementation(async (name: string) => name === "begin_order_shipment" ? { data: { id: "ship-1", replay: false }, error: null } : { data: true, error: null });
    m.add.mockResolvedValueOnce({ trackingCode: "4136-3404045", trackingUrl: null, statusId: null, statusLabel: null });
    const outcome = await createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "0b7c4e0e-1d2f-4a8b-9c3d-2e1f0a9b8c7d");
    expect(outcome).toMatchObject({ state: "created", trackingCode: "4136-3404045" });
    expect(outcome.message).toContain("Express 24");
    expect(m.add).toHaveBeenCalledWith(expect.anything(), expect.anything(), { externalId: "1003-0b7c4e0e", idempotencyKey: "0b7c4e0e-1d2f-4a8b-9c3d-2e1f0a9b8c7d" });
    expect(m.setStatus).not.toHaveBeenCalled();
    m.add.mockRejectedValueOnce(new Express24Error("Express 24 nuk dha një përgjigje të qartë.", 200, true));
    const unclear = await createShipment("b", "u", await prepareShipment("b", { orderNumber: 1003 }), "req2");
    expect(unclear.state).toBe("uncertain");
    expect(m.rpc).toHaveBeenLastCalledWith("finish_order_shipment", expect.objectContaining({ p_state: "uncertain" }));
  });

  it("matches a city by spelling only (case, accents, spaces), never by guessing", () => {
    expect(matchCity("  tiranë ", ["Tirane"])).toBe("Tirane");
    expect(matchCity("Tiranë e Re", ["Tirane"])).toBeNull();
    expect(matchCity(null, ["Tirane"])).toBeNull();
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

describe("canceling an Express 24 parcel", () => {
  const created = { id: "ship-1", provider: "express24", tracking_code: "4474-4002273", state: "created" };
  it("frees the order once Express 24 answers that the parcel is canceled", async () => {
    m.courier = express24("x24-e");
    m.shipment = created;
    m.cancel.mockResolvedValue(true);
    await cancelShipment("b", "order-1");
    expect(m.cancel).toHaveBeenCalledWith(expect.anything(), "4474-4002273", expect.any(String));
    expect(m.updates).toContainEqual(expect.objectContaining({ state: "failed", error: "canceled_at_courier", tracking_code: null, carrier_status_id: null }));
  });
  it("keeps the parcel when Express 24 refuses, or gives no clear answer", async () => {
    m.courier = express24("x24-f");
    m.shipment = created;
    m.cancel.mockRejectedValueOnce(new Express24Error("Statusi aktual nuk lejon anulimin.", 409, false));
    await expect(cancelShipment("b", "order-1")).rejects.toThrow("nuk e anuloi pakon 4474-4002273: Statusi aktual");
    m.cancel.mockRejectedValueOnce(new Express24Error("timeout", null, true));
    await expect(cancelShipment("b", "order-1")).rejects.toThrow("nuk dha përgjigje të qartë");
    expect(m.updates).toEqual([]);
  });
});

describe("reading a parcel's tracking", () => {
  const created = { id: "ship-1", provider: "express24", tracking_code: "4474-4006902", state: "created" };
  it("an older entry never replaces a newer status, but a shipment without a status takes it (a parcel sent again after a cancel)", async () => {
    m.courier = express24("x24-g");
    m.shipment = created;
    m.status.mockResolvedValue([{ statusId: null, label: "U krijua", notes: null, occurredAt: "2026-12-07T09:48:09.000Z" }]);
    await refreshShipment("b", "order-1");
    expect(m.updates).toContainEqual(expect.objectContaining({ carrier_status_label: "U krijua", carrier_status_at: "2026-12-07T09:48:09.000Z" }));
    expect(m.guards).toEqual(["carrier_status_at.is.null,carrier_status_at.lte.2026-12-07T09:48:09.000Z,and(carrier_status_id.is.null,carrier_status_label.is.null)"]);
  });

  it("an entry read again with its status id replaces the old API's copy without one", async () => {
    m.courier = express24("x24-i");
    m.shipment = created;
    m.status.mockResolvedValue([{ statusId: 0, label: "U krijua", notes: null, occurredAt: "2026-12-07T09:48:09.000Z" }, { statusId: null, label: "Shënim", notes: null, occurredAt: "2026-12-07T10:00:00.000Z" }]);
    await refreshShipment("b", "order-1");
    expect(m.deletes).toEqual([["shipment_id=ship-1", "status_id is null", "occurred_at=2026-12-07T09:48:09.000Z", "label=U krijua"]]);
  });

  it("checks every open parcel in the background, counting one whose courier cannot be read and going on", async () => {
    m.courier = express24("x24-h");
    m.shipment = created;
    m.open = [{ business_id: "b", order_id: "order-1" }, { business_id: "b", order_id: "order-2" }];
    m.status.mockRejectedValueOnce(new Express24Error("timeout", null, true))
      .mockResolvedValueOnce([{ statusId: null, label: "Në dorëzim", notes: null, occurredAt: "2026-12-07T12:00:00.000Z" }]);
    expect(await refreshOpenShipments({ budgetMs: 60_000 })).toEqual({ open: 2, refreshed: 1, failed: 1, skipped: 0 });
    expect(m.updates).toContainEqual(expect.objectContaining({ carrier_status_label: "Në dorëzim" }));
  });

  it("leaves the rest for the next run once the time budget is spent", async () => {
    m.open = [{ business_id: "b", order_id: "order-1" }];
    expect(await refreshOpenShipments({ budgetMs: -1 })).toEqual({ open: 1, refreshed: 0, failed: 0, skipped: 1 });
  });
});
