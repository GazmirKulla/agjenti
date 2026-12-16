import { beforeEach, describe, expect, it, vi } from "vitest";

// The catalog sync stores the delivery the website declares (contract 2.1) without letting it fail the products' sync.
const rpc = vi.fn(), recordSystem = vi.fn(), fetchCatalog = vi.fn(), updates: unknown[] = [], keepPhoto = vi.fn(async (_b: string, url: string) => url);
const linked = { id: "p1", name: "Bluzë", external_id: "x1", image_url: null as string | null, description: null as string | null, external_spec: null as { description?: string } | null };
const query = (result: unknown) => {
  const chain: Record<string, unknown> = {};
  for (const name of ["select", "eq", "not", "in"]) chain[name] = () => chain;
  chain.update = (values: unknown) => { updates.push(values); return chain; };
  chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  return chain;
};
// One linked product, which the website no longer lists: the products' part of the sync is not what these tests check.
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => query({ data: [linked], error: null }), rpc }) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: (...args: unknown[]) => recordSystem(...args) }));
vi.mock("@/lib/integrations/zana", () => ({ fetchLinkedCatalogDocument: (...args: unknown[]) => fetchCatalog(...args) }));
vi.mock("./photo-copy", () => ({
  keepProductPhoto: (businessId: string, url: string) => keepPhoto(businessId, url),
  storedPhoto: (url: string) => url.startsWith("https://platform.test/storage/"),
}));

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
      methods: [{ externalId: "store", kind: "pickup", label: "Dyqani", eta: null, notes: null, customerFields: [], paymentIds: [], rates: [] }] } });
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

describe("the product's photo during the sync", () => {
  const website = { id: "x1", name: "Bluzë", priceMode: "fixed", price: 1200, currency: "ALL", image: "https://db.store.test/p/new.jpg" };
  beforeEach(() => {
    rpc.mockReset(); recordSystem.mockReset(); fetchCatalog.mockReset(); updates.length = 0; keepPhoto.mockClear();
    rpc.mockResolvedValue({ error: null });
    fetchCatalog.mockResolvedValue({ currency: "ALL", products: [website] });
  });
  const photos = () => updates.filter((u): u is { image_url: string } => typeof u === "object" && u !== null && "image_url" in u);
  it("replaces a website link that may have stopped working with the website's current photo, copied", async () => {
    linked.image_url = "https://old-storage.test/p/old.jpg";
    keepPhoto.mockResolvedValueOnce("https://platform.test/storage/p1.jpg");
    expect((await syncLinkedProducts({ businessId: "b", userId: "u" })).synced).toBe(1);
    expect(keepPhoto).toHaveBeenCalledWith("b", website.image);
    expect(photos()).toEqual([{ image_url: "https://platform.test/storage/p1.jpg" }]);
  });
  it("keeps the photo the owner chose and leaves a link that is already the website's", async () => {
    for (const current of ["https://platform.test/storage/own.jpg", website.image]) {
      linked.image_url = current;
      await syncLinkedProducts({ businessId: "b", userId: "u" });
    }
    expect(photos()).toEqual([]);
    linked.image_url = null;
    await syncLinkedProducts({ businessId: "b", userId: "u" });
    expect(photos()).toEqual([{ image_url: website.image }]);
  });
});

describe("the product's description during the sync", () => {
  const run = async (description: string | undefined, current: string | null, before?: string) => {
    rpc.mockReset(); rpc.mockResolvedValue({ error: null }); updates.length = 0;
    linked.description = current; linked.external_spec = before ? { description: before } : null;
    fetchCatalog.mockResolvedValue({ currency: "ALL", products: [{ id: "x1", name: "Bluzë", priceMode: "fixed", price: 1200, currency: "ALL", options: [], description }] });
    await syncLinkedProducts({ businessId: "b", userId: "u" });
    linked.description = null; linked.external_spec = null;
    return updates.filter((u) => typeof u === "object" && u !== null && "description" in u);
  };
  it("fills an empty one and follows the website's later changes, as plain text", async () => {
    expect(await run("<p>Bluzë  pambuku.</p>", null)).toEqual([{ description: "Bluzë pambuku." }]);
    expect(rpc).toHaveBeenCalledWith("sync_linked_product", expect.objectContaining({ p_spec: expect.objectContaining({ description: "Bluzë pambuku." }) }));
    expect(await run("E re.", "E vjetër.", "E vjetër.")).toEqual([{ description: "E re." }]);
  });
  it("keeps the owner's own text, and any text when the website sends none", async () => {
    expect(await run("E re.", "Teksti im.", "E vjetër.")).toEqual([]);
    expect(await run(undefined, "E vjetër.", "E vjetër.")).toEqual([]);
  });
});
