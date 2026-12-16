import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * P0.4 (docs/research/business-assistant-information-coverage-audit.md §17): the Assistant changes delivery and payment
 * (fulfillment.manage) only from the configuration it read. It reads it through the fulfillment reader (every id and
 * the revision), and the proposal must name that revision: a proposal from no read or from an older read is refused
 * before any preview. methods and payments add or update by id; an existing method or payment the proposal does not name
 * is kept, and one is removed only when its id is listed in remove. The confirmation still refuses a configuration that
 * changed after the proposal (concurrent change). The owner's preview names what is added, changed and removed.
 */
const m = vi.hoisted(() => ({ config: null as unknown, website: null as string | null, stored: [] as unknown[] }));
vi.mock("./store", () => ({
  readBusinessSettings: async () => ({}), storeOwnFields: async () => ({}), storeQuestions: async () => ({}), storeItemSetup: async () => ({}), storeModules: async () => ({}),
  storeFulfillment: async (_b: string, _u: string, raw: unknown) => { m.stored.push(raw); return { success: "Dorëzimi dhe pagesat u ruajtën." }; },
}));
vi.mock("@/lib/fulfillment/config", async () => ({
  ...(await vi.importActual<typeof import("@/lib/fulfillment/config")>("@/lib/fulfillment/config")),
  readFulfillmentConfig: async () => structuredClone(m.config), readOrdersWebsite: async () => m.website,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
import { executeSettingsOperation, prepareSettingsOperation } from "./operations";
import { fulfillmentRevision, type FulfillmentConfig } from "@/lib/fulfillment/config";
import { readFulfillmentFacts } from "@/lib/business-assistant/fulfillment-reader";

const COURIER = "00000000-0000-4000-8000-0000000000a1", PICKUP = "00000000-0000-4000-8000-0000000000a2", NEW = "00000000-0000-4000-8000-0000000000a3";
const CASH = "00000000-0000-4000-8000-0000000000b1", BANK = "00000000-0000-4000-8000-0000000000b2";
const method = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, kind: "courier", label, isActive: true, feeMode: "flat", flatFee: 300, freeAbove: null,
  feeCurrency: "ALL", eta: null, notes: null, customerFields: [{ key: "city", required: true }, { key: "address", required: true }], zones: [], paymentIds: [CASH], ...extra });
const stored = (): FulfillmentConfig => ({
  methods: [method(COURIER, "Korrier"), method(PICKUP, "Merre në dyqan", { kind: "pickup", feeMode: "none", flatFee: null, customerFields: [], paymentIds: [CASH, BANK] })],
  payments: [{ id: CASH, kind: "cash_on_delivery", label: "Para në dorë", instructions: null, isActive: true }, { id: BANK, kind: "bank_transfer", label: "Bankë", instructions: null, isActive: true }],
} as FulfillmentConfig);
const revision = () => fulfillmentRevision(m.config as FulfillmentConfig);
const prepare = (input: Record<string, unknown>) => prepareSettingsOperation("b", "fulfillment.manage", input);
const savedOf = () => m.stored.at(-1) as FulfillmentConfig;
beforeEach(() => { m.config = stored(); m.website = null; m.stored = []; });

describe("the Assistant reads delivery and payment before changing them", () => {
  it("the fulfillment reader gives every method and payment with its id, the revision and who manages it", async () => {
    const out = await readFulfillmentFacts({ businessId: "b", slug: "zana" });
    expect(out.status).toBe("read");
    expect(out.facts[0].values).toMatchObject({ managedBy: "agjenti", revision: revision(),
      methods: [{ id: COURIER, label: "Korrier", feeMode: "flat", flatFee: 300, paymentIds: [CASH] }, { id: PICKUP, label: "Merre në dyqan" }],
      payments: [{ id: CASH, label: "Para në dorë" }, { id: BANK, label: "Bankë" }] });
    m.website = "shop.example";
    expect((await readFulfillmentFacts({ businessId: "b", slug: "zana" })).facts[0].values).toMatchObject({ managedBy: "website" });
  });

  it("refuses a proposal that did not read the current configuration", async () => {
    await expect(prepare({ methods: [method(COURIER, "Korrier", { flatFee: 400 })] })).rejects.toThrow(/lexo/i);
  });

  it("refuses a proposal made from an older read (stale configuration)", async () => {
    const old = revision();
    m.config = { ...stored(), methods: [method(COURIER, "Korrier", { flatFee: 350 }), stored().methods[1]] };
    await expect(prepare({ base_revision: old, methods: [method(COURIER, "Korrier", { flatFee: 400 })] })).rejects.toThrow(/ndryshuan|lexo/i);
  });
});

describe("add, update, remove and replace", () => {
  it("updates one method by id and keeps every method and payment it does not name", async () => {
    const prepared = await prepare({ base_revision: revision(), methods: [method(COURIER, "Korrier", { flatFee: 400 })] });
    expect(prepared.lines.map(l => l.label)).toEqual(["Ndryshon: Korrier"]);
    await executeSettingsOperation("b", "u", "fulfillment.manage", { base_revision: revision(), methods: [method(COURIER, "Korrier", { flatFee: 400 })] }, prepared.snapshot);
    expect(savedOf().methods.map(x => [x.id, x.flatFee])).toEqual([[COURIER, 400], [PICKUP, null]]);
    expect(savedOf().payments.map(p => p.id)).toEqual([CASH, BANK]);
  });

  it("adds a method with a new id after the existing ones", async () => {
    const input = { base_revision: revision(), methods: [method(NEW, "Postë ekspres", { flatFee: 600 })] };
    const prepared = await prepare(input);
    expect(prepared.lines.map(l => l.label)).toEqual(["Shtohet: Postë ekspres"]);
    await executeSettingsOperation("b", "u", "fulfillment.manage", input, prepared.snapshot);
    expect(savedOf().methods.map(x => x.id)).toEqual([COURIER, PICKUP, NEW]);
  });

  it("removes only what remove names, and a removed payment leaves the methods that accepted it", async () => {
    const input = { base_revision: revision(), remove: [PICKUP, BANK] };
    const prepared = await prepare(input);
    expect(prepared.lines.map(l => l.label)).toEqual(["Hiqet: Merre në dyqan", "Hiqet pagesa: Bankë"]);
    await executeSettingsOperation("b", "u", "fulfillment.manage", input, prepared.snapshot);
    expect(savedOf().methods.map(x => x.id)).toEqual([COURIER]);
    expect(savedOf().payments.map(p => p.id)).toEqual([CASH]);
  });

  it("replaces the whole configuration only when every old id is removed explicitly", async () => {
    const input = { base_revision: revision(), remove: [COURIER, PICKUP], methods: [method(NEW, "Postë ekspres")] };
    await executeSettingsOperation("b", "u", "fulfillment.manage", input, (await prepare(input)).snapshot);
    expect(savedOf().methods.map(x => x.id)).toEqual([NEW]);
  });

  it("refuses to remove an id the configuration does not have, and to update and remove the same one", async () => {
    await expect(prepare({ base_revision: revision(), remove: [NEW] })).rejects.toThrow(/nuk/i);
    await expect(prepare({ base_revision: revision(), remove: [COURIER], methods: [method(COURIER, "Korrier")] })).rejects.toThrow();
  });

  it("refuses at confirmation when the configuration changed after the proposal (concurrent change)", async () => {
    const input = { base_revision: revision(), methods: [method(COURIER, "Korrier", { flatFee: 400 })] };
    const prepared = await prepare(input);
    m.config = { ...stored(), methods: [stored().methods[0]] };
    await expect(executeSettingsOperation("b", "u", "fulfillment.manage", input, prepared.snapshot)).rejects.toThrow(/ndryshuan/);
    expect(m.stored).toEqual([]);
  });
});
