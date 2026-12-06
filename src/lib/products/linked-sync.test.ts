import { beforeEach, describe, expect, it, vi } from "vitest";

// The catalog sync stores the delivery the website declares (contract 2.1) without letting it fail the products' sync.
const rpc = vi.fn(), recordSystem = vi.fn(), fetchCatalog = vi.fn(), updates: unknown[] = [];
const query = (result: unknown) => {
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "eq", "not", "in"]) chain[name] = () => chain;
  chain.update = (values: unknown) => { updates.push(values); return chain; };
  chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  return chain;
};
// One linked product, which the website no longer lists: the products' part of the sync is not what these tests check.
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => query({ data: [{ id: "p1", name: "Bluzë", external_id: "x1", image_url: null }], error: null }), rpc }) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: (...args: unknown[]) => recordSystem(...args) }));
vi.mock("@/lib/integrations/zana", () => ({ fetchLinkedCatalogDocument: (...args: unknown[]) => fetchCatalog(...args) }));
vi.mock("./photo-copy", () => ({ keepProductPhoto: async () => null }));

const { declaresDiscounts, describeSync, syncLinkedProducts } = await import("./linked-sync");

describe("what the sync reports about the website's delivery", () => {
  it("names each outcome, and only an invalid or failed one is a problem", () => {
    expect(describeSync({ synced: 2, missing: [], failed: [], fulfillment: "synced" })).toEqual({ success: "2 produkte u përditësuan nga webi. Dorëzimi dhe pagesat u përditësuan nga webi." });
    expect(describeSync({ synced: 2, missing: [], failed: [], fulfillment: "removed" }).success).toContain("mënyrat e tij u hoqën");
    expect(describeSync({ synced: 2, missing: [], failed: [], fulfillment: "invalid" }).error).toContain("mbeti ai i mëparshmi");
    expect(describeSync({ synced: 2, missing: [], failed: [], fulfillment: "failed" }).error).toContain("nuk u ruajt");
    expect(describeSync({ synced: 2, missing: [], failed: [] })).toEqual({ success: "2 produkte u përditësuan nga webi." });
  });
});

describe("the website's delivery during the sync", () => {
  beforeEach(() => { rpc.mockReset(); recordSystem.mockReset(); fetchCatalog.mockReset(); });
  const run = async (fulfillment: unknown, rpcError: { message: string } | null = null) => {
    rpc.mockResolvedValue({ error: rpcError });
    fetchCatalog.mockResolvedValue({ currency: "ALL", products: [], fulfillment });
    return syncLinkedProducts({ businessId: "b", userId: "u" });
  };
  it("stores a valid declaration as the website's", async () => {
    const result = await run({ methods: [{ id: "store", kind: "pickup", label: "Dyqani", fields: [], payments: [] }] });
    expect(result.fulfillment).toBe("synced");
    expect(rpc).toHaveBeenCalledWith("save_website_fulfillment", { p_business: "b", p_config: { payments: [],
      methods: [{ externalId: "store", kind: "pickup", label: "Dyqani", eta: null, notes: null, customerFields: [], paymentIds: [] }] } });
    expect(recordSystem).toHaveBeenCalledWith("system.website_fulfillment", "synced", { businessId: "b", reason: undefined });
    expect(result.missing).toEqual(["Bluzë"]);
  });
  it("removes the website's methods when the catalog no longer declares any", async () => {
    const result = await run(undefined);
    expect(result.fulfillment).toBe("removed");
    expect(rpc).toHaveBeenCalledWith("save_website_fulfillment", { p_business: "b", p_config: null });
  });
  it("leaves the stored methods as they were for a broken declaration, and still syncs the products", async () => {
    const result = await run({ methods: [{ id: "store", kind: "drone", label: "X", fields: [], payments: [] }] });
    expect(result.fulfillment).toBe("invalid");
    expect(rpc).not.toHaveBeenCalledWith("save_website_fulfillment", expect.anything());
    expect(recordSystem).toHaveBeenCalledWith("system.website_fulfillment", "invalid", { businessId: "b", reason: "invalid_website_fulfillment" });
  });
  it("reports a write that failed", async () => {
    expect((await run({ methods: [{ id: "store", kind: "pickup", label: "Dyqani", fields: [], payments: [] }] }, { message: "boom" })).fulfillment).toBe("failed");
  });
});

describe("the discounts the website's orders accept (contract 2.2)", () => {
  beforeEach(() => { rpc.mockReset(); recordSystem.mockReset(); fetchCatalog.mockReset(); updates.length = 0; rpc.mockResolvedValue({ error: null }); });
  it("is only an explicit \"orders\": {\"discounts\": true}", () => {
    expect(declaresDiscounts({ discounts: true })).toBe(true);
    for (const orders of [undefined, null, true, [], { discounts: "true" }, { discounts: 1 }, { discount: true }]) expect(declaresDiscounts(orders)).toBe(false);
  });
  it("follows the catalog at every sync: declared, then withdrawn", async () => {
    fetchCatalog.mockResolvedValue({ currency: "ALL", products: [], orders: { discounts: true } });
    expect((await syncLinkedProducts({ businessId: "b", userId: "u" })).discounts).toBe("declared");
    fetchCatalog.mockResolvedValue({ currency: "ALL", products: [] });
    expect((await syncLinkedProducts({ businessId: "b", userId: "u" })).discounts).toBe("not_declared");
    expect(updates).toEqual([{ website_discounts: true }, { website_discounts: false }]);
    expect(recordSystem).toHaveBeenCalledWith("system.website_discounts", "declared", { businessId: "b", reason: undefined });
  });
});
