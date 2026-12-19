import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductRow } from "./catalog";
vi.mock("@/lib/dashboard/modules/entitlements", () => ({ loadAllowedModules: async () => ["products", "orders", "workflows"] }));
const businessWorkflow = vi.hoisted(() => vi.fn());
vi.mock("@/lib/workflows/visual/business-workflow", () => ({ publishedBusinessWorkflow: businessWorkflow }));
const m = vi.hoisted(() => ({ user: vi.fn(), access: vi.fn(), from: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: m.user, requireBusinessAccess: m.access }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: m.from }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { updateCatalogField, updateProductContent } from "./inline-actions";

const id = "00000000-0000-4000-8000-000000000001";
const stamp = "2026-10-08T09:00:00.000Z";
let product: ProductRow & { business_id: string };
let queries: { table: string; eq: Record<string, unknown>; changes?: Record<string, unknown> }[];
let staleDuringWrite: boolean, writeFails: boolean;
let variants: { price_amount: number | null; is_active: boolean }[];
beforeEach(() => {
  vi.clearAllMocks();
  businessWorkflow.mockResolvedValue(null); queries = [];
  staleDuringWrite = writeFails = false; variants = [];
  product = { id, business_id: "business", name: "Puzzle", description: null, sku: null, image_url: null, source: "manual", external_id: null, price_amount: 25, currency: "EUR", is_active: false, updated_at: stamp };
  m.user.mockResolvedValue({ id: "user" }); m.access.mockResolvedValue({ business: { id: "business" } });
  m.from.mockImplementation((table: string) => {
    const query: typeof queries[number] = { table, eq: {} }; queries.push(query);
    // The product's variants are read as a list (the variant price choice).
    if (table === "product_variants") return { select: () => ({ eq: () => ({ eq: async () => ({ data: variants, error: null }) }) }) };
    const q = { select: () => q, is: () => q, eq: (key: string, value: unknown) => { query.eq[key] = value; return q; }, update: (changes: Record<string, unknown>) => { query.changes = changes; m.update(changes); return q; }, maybeSingle: async () => {
      if (query.eq.id !== product.id || query.eq.business_id !== product.business_id) return { data: null, error: null };
      if (query.changes) {
        if (writeFails) return { data: null, error: { code: "failure" } };
        if (staleDuringWrite || query.eq.updated_at !== product.updated_at) return { data: null, error: null };
        product = { ...product, ...query.changes };
      }
      return { data: { ...product }, error: null };
    } };
    return q;
  });
});
const activate = () => updateCatalogField("test", { id, field: "is_active", value: true, updatedAt: stamp });

describe("the catalog's quick change: public or draft", () => {
  it("rejects unauthenticated users and products outside the authorized business", async () => {
    m.user.mockResolvedValue(null); expect((await activate()).error).toBeTruthy();
    m.user.mockResolvedValue({ id: "user" }); m.access.mockResolvedValue(null); expect((await activate()).error).toBeTruthy();
    m.access.mockResolvedValue({ business: { id: "business" } }); product.business_id = "victim";
    expect((await activate()).error).toContain("biznes"); expect(m.update).not.toHaveBeenCalled();
  });
  it("accepts only the product's status: no workflow or template is linked to a product", async () => {
    for (const change of [{ field: "price_amount", value: 0 }, { field: "is_active", value: "true" }, { field: "workflow_id", value: null }, { field: "product_type_id", value: null }]) {
      expect((await updateCatalogField("test", { id, updatedAt: stamp, ...change } as unknown as Parameters<typeof updateCatalogField>[1])).error).toBeTruthy();
    }
    expect(m.update).not.toHaveBeenCalled();
  });
  it("names activation requirements", async () => {
    product.price_amount = null;
    expect((await activate()).error).toMatch(/çmimi.*monedha/);
    expect(m.update).not.toHaveBeenCalled();
  });
  it("publishes a valid product from its own data: the agent sells it, with tenant and revision guards", async () => {
    product.price_amount = 0;
    const main = { name: "Agjenti automatik", active: true, status: "Merr porosi" };
    businessWorkflow.mockResolvedValue(main);
    const result = await activate();
    expect(result.product).toMatchObject({ is_active: true, price_amount: 0, business_workflow: main });
    // Public means the agent takes orders: an older "information only" product is sold again.
    expect(m.update.mock.calls[0][0]).toEqual({ is_active: true, agent_orders: true, updated_at: expect.any(String) });
    expect(queries.at(-1)).toMatchObject({ table: "products", eq: { business_id: "business", id, updated_at: stamp } });
    expect(queries.every(query => query.table === "products")).toBe(true);
  });
  it("publishing does not depend on reading the business's process", async () => {
    businessWorkflow.mockRejectedValue(new Error("unavailable"));
    expect((await activate()).product?.is_active).toBe(true);
  });
  it("returns an incomplete product to draft", async () => {
    product.is_active = true; product.price_amount = null;
    expect((await updateCatalogField("test", { id, field: "is_active", value: false, updatedAt: stamp })).product?.is_active).toBe(false);
  });
  it("rejects both stale reads and a concurrent change between validation and writing", async () => {
    product.updated_at = "2026-10-08T10:00:00.000Z";
    expect((await activate()).error).toContain("ndryshoi"); expect(m.update).not.toHaveBeenCalled();
    product.updated_at = stamp; staleDuringWrite = true;
    expect((await activate()).error).toContain("ndryshoi"); expect(product.is_active).toBe(false);
  });
  it("reports database failures without claiming success", async () => {
    writeFails = true;
    expect(await activate()).toEqual({ error: "Ndryshimi nuk u ruajt. Provo përsëri." });
    expect(product.is_active).toBe(false);
  });
});

describe("the pencil on the product page: name and description alone", () => {
  const edit = (change: Partial<Parameters<typeof updateProductContent>[1]> = {}) =>
    updateProductContent("test", { id, name: "  Puzzle 1000  ", description: "Një puzzle me 1000 copë.\n\nPër të rritur.", updatedAt: stamp, ...change });
  it("writes only the name and description, with tenant and revision guards", async () => {
    expect((await edit()).success).toBeTruthy();
    expect(Object.keys(m.update.mock.calls[0][0]).sort()).toEqual(["description", "name", "updated_at"]);
    expect(product).toMatchObject({ name: "Puzzle 1000", description: "Një puzzle me 1000 copë.\n\nPër të rritur.", price_amount: 25, is_active: false });
    expect(queries.at(-1)?.eq).toMatchObject({ business_id: "business", id, updated_at: stamp });
  });
  it("an empty description is cleared", async () => {
    product.description = "e vjetër";
    expect((await edit({ description: "   " })).success).toBeTruthy();
    expect(product.description).toBeNull();
  });
  it("refuses a product changed meanwhile or in another business, and invalid content, without writing", async () => {
    product.updated_at = "2026-10-08T09:05:00.000Z";
    expect((await edit()).error).toMatch(/ndryshoi/);
    product.updated_at = stamp; product.business_id = "victim";
    expect((await edit()).error).toBeTruthy();
    product.business_id = "business";
    const writes = m.update.mock.calls.length;
    for (const change of [{ name: " a " }, { name: "x".repeat(181) }, { description: "x".repeat(4001) }, { id: "nope" }, { updatedAt: "dje" }])
      expect((await edit(change)).error).toBeTruthy();
    expect(m.update.mock.calls.length).toBe(writes);
    expect(product.name).toBe("Puzzle");
  });
});

describe("how the agent tells the variants' prices", () => {
  const choose = (value: unknown, updatedAt = stamp) => updateCatalogField("test", { id, field: "variant_price_display", value, updatedAt } as Parameters<typeof updateCatalogField>[1]);
  const priced = (...prices: number[]) => { variants = prices.map(price => ({ price_amount: price, is_active: true })); };

  it("saves each, range or automatic for a product with more than three prices, with tenant and revision guards", async () => {
    priced(1000, 2000, 3000, 4000, 4000);
    const saved = await choose("each");
    expect(saved.error).toBeUndefined();
    expect(product.variant_price_display).toBe("each");
    const write = queries.find(query => query.changes);
    expect(write?.eq).toMatchObject({ business_id: "business", id, updated_at: stamp });
    expect((await choose(null, String(product.updated_at))).error).toBeUndefined();
    expect(product.variant_price_display).toBeNull();
  });

  it("refuses the choice up to three prices: the agent gives each one there", async () => {
    priced(2200, 2200, 2700, 2700, 3000);
    expect((await choose("range")).error).toMatch(/deri në 3 çmime/);
    // A variant not on sale does not count.
    variants.push({ price_amount: 9000, is_active: false });
    expect((await choose("range")).error).toMatch(/deri në 3 çmime/);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("refuses an unknown value, a stale revision and another business's product", async () => {
    priced(1, 2, 3, 4);
    expect((await choose("cheapest")).error).toBeTruthy();
    expect((await choose("each", "2026-10-08T08:00:00.000Z")).error).toMatch(/ndryshoi/);
    product.business_id = "victim";
    expect((await choose("each")).error).toMatch(/biznes/);
    expect(m.update).not.toHaveBeenCalled();
  });
});

