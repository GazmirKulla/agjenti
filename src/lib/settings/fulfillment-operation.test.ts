import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * fulfillment.manage changes delivery and payment only from the configuration the Assistant read, and only what it
 * names. The reader gives the stored revision and every id; the proposal names the revision (base_revision); the
 * confirmation passes it to save_fulfillment_config, which refuses inside its own lock when anything saved since
 * (supabase/tests/fulfillment_revision_concurrency.py proves that part on a real database). add creates with a new id,
 * update changes existing ids field by field (nested lists by their parts), remove is explicit.
 */
const m = vi.hoisted(() => ({ config: null as unknown, website: null as string | null, revision: "1734000000000" as string | null,
  stored: [] as { raw: unknown; expected?: string }[], storeError: null as string | null, products: [] as { name: string; fulfillment_method_ids: string[] }[] }));
vi.mock("./store", () => ({
  readBusinessSettings: async () => ({}), storeOwnFields: async () => ({}), storeQuestions: async () => ({}), storeItemSetup: async () => ({}), storeModules: async () => ({}),
  storeFulfillment: async (_b: string, _u: string, raw: unknown, expected?: string) => {
    if (m.storeError) return { error: m.storeError };
    m.stored.push({ raw, expected }); return { success: "Dorëzimi dhe pagesat u ruajtën." };
  },
}));
vi.mock("@/lib/fulfillment/config", async () => ({
  ...(await vi.importActual<typeof import("@/lib/fulfillment/config")>("@/lib/fulfillment/config")),
  readFulfillmentConfig: async () => structuredClone(m.config), readOrdersWebsite: async () => m.website,
  readFulfillmentRevision: async () => { if (m.revision === null) throw new Error("fulfillment_revision_unavailable"); return m.revision; },
}));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: async (businessId: string, userId: string) => ({ userId, business: { id: businessId } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "eq", "overlaps"]) chain[name] = () => chain;
  chain.limit = async () => ({ data: m.products, error: null });
  return chain;
} }) }));
import { executeSettingsOperation, prepareSettingsOperation } from "./operations";
import type { FulfillmentConfig } from "@/lib/fulfillment/config";
import { readFulfillmentFacts } from "@/lib/business-assistant/fulfillment-reader";
import { newReaderTurn, runReader } from "@/lib/business-assistant/readers";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURIER = id(1), PICKUP = id(2), NEW = id(3), CASH = id(11), BANK = id(12), POK = id(13), Z_TIRANA = id(21), Z_DURRES = id(22), Z_NEW = id(23);
const LONG_NOTES = "Dërgesa bëhet nga e hëna në të shtunë. ".repeat(12).trim();
const method = (mid: string, label: string, extra: Record<string, unknown> = {}) => ({ id: mid, kind: "courier", label, isActive: true, feeMode: "flat", flatFee: 300, freeAbove: null,
  feeCurrency: "ALL", eta: null, notes: null, customerFields: [{ key: "city", required: true }, { key: "address", required: true }], zones: [], paymentIds: [CASH, BANK], ...extra });
const stored = (): FulfillmentConfig => ({
  methods: [
    method(COURIER, "Korrier", { notes: LONG_NOTES, otherFees: { EUR: { flatFee: 3, freeAbove: 50 }, USD: { flatFee: 4 } } }),
    method(PICKUP, "Merre në dyqan", { kind: "pickup", feeMode: "zone", flatFee: null, customerFields: [], paymentIds: [BANK],
      zones: [{ id: Z_TIRANA, label: "Tiranë", fee: 200, eta: null, isFallback: false, otherFees: { EUR: 2 } }, { id: Z_DURRES, label: "Durrës", fee: 400, eta: null, isFallback: true }] }),
  ],
  payments: [{ id: CASH, kind: "cash_on_delivery", label: "Para në dorë", instructions: null, isActive: true }, { id: BANK, kind: "bank_transfer", label: "Bankë", instructions: "IBAN AL00 0000", isActive: true }],
} as FulfillmentConfig);
const prepare = (input: Record<string, unknown>) => prepareSettingsOperation("b", "fulfillment.manage", { base_revision: m.revision, ...input });
const run = async (input: Record<string, unknown>) => {
  const prepared = await prepare(input);
  await executeSettingsOperation("b", "u", "fulfillment.manage", { base_revision: m.revision, ...input }, prepared.snapshot);
  return { labels: prepared.lines.map(l => l.label), lines: prepared.lines, saved: m.stored.at(-1)!.raw as FulfillmentConfig, expected: m.stored.at(-1)!.expected };
};
const methodOf = (config: FulfillmentConfig, mid: string) => config.methods.find(x => x.id === mid)!;
beforeEach(() => { m.config = stored(); m.website = null; m.revision = "1734000000000"; m.stored = []; m.storeError = null; m.products = []; });

describe("the fulfillment reader", () => {
  it("leads with the index the proposal needs (revision, every id), then each method's details whole", async () => {
    const out = await readFulfillmentFacts({ businessId: "b", slug: "zana" });
    expect(out.status).toBe("read");
    expect(out.facts[0].values).toMatchObject({ managedBy: "agjenti", revision: "1734000000000",
      methods: [{ id: COURIER, label: "Korrier", active: true }, { id: PICKUP, label: "Merre në dyqan" }], payments: [{ id: CASH }, { id: BANK }] });
    // Stored values are never shortened, so copying one back changes nothing.
    expect(out.facts[1].values).toMatchObject({ method: COURIER, notes: LONG_NOTES, paymentIds: [CASH, BANK], otherFees: { EUR: { flatFee: 3, freeAbove: 50 } } });
    expect(out.facts[2].values).toMatchObject({ method: PICKUP, zones: [{ id: Z_TIRANA, fee: 200 }, { id: Z_DURRES, fee: 400, isFallback: true }] });
    expect(out.facts[3].values).toEqual({ payments: [{ id: CASH, instructions: null }, { id: BANK, instructions: "IBAN AL00 0000" }] });
    m.website = "shop.example";
    expect((await readFulfillmentFacts({ businessId: "b", slug: "zana" })).facts[0].values).toMatchObject({ managedBy: "website" });
  });

  it("without the revision (migration not applied) says unavailable instead of giving a configuration that cannot be changed safely", async () => {
    m.revision = null;
    expect(await readFulfillmentFacts({ businessId: "b", slug: "zana" })).toMatchObject({ status: "unavailable", reason: "fulfillment_revision_unavailable", facts: [] });
  });

  it("keeps the revision when a large configuration does not fit what is left of the evidence budget", async () => {
    const zones = Array.from({ length: 30 }, (_, i) => ({ id: id(100 + i), label: `Zona e largët numër ${i}`, fee: 100 + i, eta: "2–3 ditë pune", isFallback: false }));
    m.config = { payments: stored().payments, methods: Array.from({ length: 10 }, (_, i) => method(id(200 + i), `Mënyra ${i}`, { feeMode: "zone", flatFee: null, zones, notes: LONG_NOTES })) };
    const turn = newReaderTurn();
    turn.tokens = 3_000;
    const access = { businessId: "b", userId: "u", modules: ["orders"], catalogSource: "internal", session: { slug: "zana", request: new Request("http://local") } };
    const result = await runReader(access as never, "fulfillment", {}, turn) as { status: string; complete: boolean; reason?: string; facts: { values?: Record<string, unknown> }[] };
    expect(result.status).toBe("read");
    expect(result.facts[0].values).toMatchObject({ revision: "1734000000000" });
    expect((result.facts[0].values!.methods as unknown[]).length).toBe(10);
    expect(result.complete).toBe(false);
    expect(result.reason).toMatch(/evidence_budget/);
  });
});

describe("the proposal starts from the stored revision", () => {
  it("refuses a proposal that did not read the configuration, one from an older read, and one whose revision cannot be checked", async () => {
    const change = { update: { methods: [{ id: COURIER, flatFee: 400 }] } };
    await expect(prepareSettingsOperation("b", "fulfillment.manage", change)).rejects.toThrow(/Lexo së pari/);
    await expect(prepareSettingsOperation("b", "fulfillment.manage", { base_revision: "1733999999999", ...change })).rejects.toThrow(/ndryshuan/);
    m.revision = null;
    await expect(prepareSettingsOperation("b", "fulfillment.manage", { base_revision: "1734000000000", ...change })).rejects.toThrow(/nuk u verifikua/);
  });

  it("passes the prepared revision to the save, which the database checks under its lock", async () => {
    const { expected } = await run({ update: { methods: [{ id: COURIER, flatFee: 400 }] } });
    expect(expected).toBe("1734000000000");
  });

  it("surfaces the database's refusal of a save that came after the revision, and refuses a changed configuration before writing", async () => {
    m.storeError = "Dorëzimi dhe pagesat ndryshuan ndërkohë nga një ruajtje tjetër. Lexoji përsëri: asgjë nuk u ndryshua.";
    await expect(run({ update: { methods: [{ id: COURIER, flatFee: 400 }] } })).rejects.toThrow(/ndryshuan ndërkohë/);
    m.storeError = null;
    const prepared = await prepare({ update: { methods: [{ id: COURIER, flatFee: 400 }] } });
    m.config = { ...stored(), methods: [stored().methods[0]] };
    await expect(executeSettingsOperation("b", "u", "fulfillment.manage", { base_revision: m.revision, update: { methods: [{ id: COURIER, flatFee: 400 }] } }, prepared.snapshot)).rejects.toThrow(/ndryshuan/);
    await expect(executeSettingsOperation("b", "u", "fulfillment.manage", { update: { methods: [{ id: COURIER, flatFee: 400 }] } }, { fulfillment: stored() })).rejects.toThrow(/pa versionin/);
    expect(m.stored).toEqual([]);
  });
});

describe("add, update and remove", () => {
  it("updates one field of one method and keeps everything it does not name, nested values included", async () => {
    const { labels, saved } = await run({ update: { methods: [{ id: COURIER, flatFee: 400 }] } });
    expect(labels).toEqual(["Ndryshon: Korrier"]);
    expect(methodOf(saved, COURIER)).toEqual({ ...stored().methods[0], flatFee: 400 });
    expect(methodOf(saved, PICKUP)).toEqual(stored().methods[1]);
    expect(saved.payments).toEqual(stored().payments);
  });

  it("adds a method with a new id after the existing ones, and refuses add with an id that exists", async () => {
    const { labels, saved } = await run({ add: { methods: [method(NEW, "Postë ekspres", { flatFee: 600 })] } });
    expect(labels).toEqual(["Shtohet: Postë ekspres"]);
    expect(saved.methods.map(x => x.id)).toEqual([COURIER, PICKUP, NEW]);
    await expect(prepare({ add: { methods: [method(COURIER, "Korrier 2")] } })).rejects.toThrow(/ekziston/);
  });

  it("refuses an update of an id that does not exist instead of creating it", async () => {
    await expect(prepare({ update: { methods: [method(NEW, "Postë ekspres")] } })).rejects.toThrow(/vetëm atë që ekziston/);
    await expect(prepare({ update: { payments: [{ id: POK, label: "POK" }] } })).rejects.toThrow(/vetëm atë që ekziston/);
    expect(m.stored).toEqual([]);
  });

  it("removes a payment from the configuration and from a kept method that accepted it", async () => {
    const { labels, saved } = await run({ remove: [BANK] });
    expect(labels).toEqual(["Ndryshon: Korrier", "Ndryshon: Merre në dyqan", "Hiqet pagesa: Bankë", "Pa pagesë: Merre në dyqan"]);
    expect(methodOf(saved, COURIER).paymentIds).toEqual([CASH]);
    expect(methodOf(saved, PICKUP).paymentIds).toEqual([]);
    expect(saved.payments.map(p => p.id)).toEqual([CASH]);
  });

  it("removes a method only when remove names it, and says which products would have no delivery left", async () => {
    m.products = [{ name: "Libër PDF", fulfillment_method_ids: [PICKUP] }, { name: "Çantë", fulfillment_method_ids: [PICKUP, COURIER] }];
    const { lines, saved } = await run({ remove: [PICKUP] });
    expect(lines.map(l => l.label)).toEqual(["Hiqet: Merre në dyqan", "Produkte me mënyra të kufizuara"]);
    expect(lines[1].after).toMatch(/1 nuk do të kenë asnjë mënyrë dorëzimi \(Libër PDF\)/);
    expect(saved.methods.map(x => x.id)).toEqual([COURIER]);
  });

  it("replaces the whole configuration only when every old id is removed explicitly", async () => {
    const { saved } = await run({ remove: [COURIER, PICKUP], add: { methods: [method(NEW, "Postë ekspres")] } });
    expect(saved.methods.map(x => x.id)).toEqual([NEW]);
  });

  it("refuses unknown ids, an update and a removal of the same id, and fields the contract does not have", async () => {
    await expect(prepare({ remove: [NEW] })).rejects.toThrow(/Nuk ka/);
    await expect(prepare({ remove: [COURIER], update: { methods: [{ id: COURIER, flatFee: 1 }] } })).rejects.toThrow(/njëkohësisht/);
    await expect(prepare({ update: { methods: [{ id: COURIER, externalId: "x" }] } })).rejects.toThrow(/fusha të panjohura externalId/);
  });

  it("copying back what the reader gave changes nothing", async () => {
    const facts = (await readFulfillmentFacts({ businessId: "b", slug: "zana" })).facts;
    const detail = facts[1].values as Record<string, unknown>;
    await expect(prepare({ update: { methods: [{ id: COURIER, notes: detail.notes, flatFee: detail.flatFee }] } })).rejects.toThrow(/tashmë kështu/);
  });
});

describe("nested values change by their parts", () => {
  it("zones: one zone's fee changes, one is added, one removed; the others and their other-currency fees stay", async () => {
    const { saved } = await run({ update: { methods: [{ id: PICKUP, zones: { update: [{ id: Z_TIRANA, fee: 250 }], add: [{ id: Z_NEW, label: "Shkodër", fee: 500, eta: null, isFallback: false }], remove: [Z_DURRES] } }] } });
    expect(methodOf(saved, PICKUP).zones).toEqual([{ id: Z_TIRANA, label: "Tiranë", fee: 250, eta: null, isFallback: false, otherFees: { EUR: 2 } },
      { id: Z_NEW, label: "Shkodër", fee: 500, eta: null, isFallback: false }]);
  });

  it("refuses a whole new list where the parts are expected, and a zone the method does not have", async () => {
    await expect(prepare({ update: { methods: [{ id: PICKUP, zones: [{ id: Z_TIRANA, label: "Tiranë", fee: 250, eta: null, isFallback: false }] }] } })).rejects.toThrow(/jo me një listë të re të plotë/);
    await expect(prepare({ update: { methods: [{ id: PICKUP, zones: { update: [{ id: Z_NEW, fee: 1 }] } }] } })).rejects.toThrow(/nuk ka zonë/);
  });

  it("customerFields, paymentIds and otherFees: only the named parts move", async () => {
    const { saved } = await run({ update: { methods: [{ id: COURIER,
      customerFields: { set: [{ key: "address", required: false }, { key: "landmark", required: false }], remove: ["city"] },
      paymentIds: { remove: [BANK] },
      otherFees: { EUR: { flatFee: 5 }, USD: null } }] } });
    const courier = methodOf(saved, COURIER);
    expect(courier.customerFields).toEqual([{ key: "address", required: false }, { key: "landmark", required: false }]);
    expect(courier.paymentIds).toEqual([CASH]);
    expect(courier.otherFees).toEqual({ EUR: { flatFee: 5, freeAbove: 50 } });
    expect(saved.payments).toEqual(stored().payments);
  });

  it("refuses a payment the configuration does not have, and a field the method does not ask", async () => {
    await expect(prepare({ update: { methods: [{ id: COURIER, paymentIds: { add: [POK] } }] } })).rejects.toThrow(/Nuk ka pagesë/);
    await expect(prepare({ update: { methods: [{ id: PICKUP, customerFields: { remove: ["email"] } }] } })).rejects.toThrow(/nuk e kërkon/);
  });
});
