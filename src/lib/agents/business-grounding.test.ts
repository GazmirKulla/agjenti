import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { exactBusinessAnswer, projectBusinessGrounding, readBusinessGrounding, readResult, type BusinessGrounding, type GroundedProduct } from "./business-grounding";
import { rankKnowledge } from "@/lib/catalogs/source-ranking";
import { renderPriceSlots, UNVERIFIED_SLOTS } from "@/lib/products/entity-bridge";

const products: GroundedProduct[] = [
  { id: "a", name: "Libri", price_amount: 20, currency: "EUR" },
  { id: "b", name: "Paketa Parashkollore", price_amount: 10, currency: "EUR" },
];
function read(rows = products): BusinessGrounding {
  return { products: readResult("products", "tenant", { data: rows, count: rows.length }),
    services: readResult("booking_services", "tenant", { data: [{ id: "s", name: "Konsulta", price_amount: 30, currency: "ALL", price_mode: "from", duration_minutes: 45, booking_enabled: false }], count: 1 }),
    knowledge: readResult("knowledge_entries", "tenant", { data: [], count: 0 }),
    documents: readResult("catalog_sections", "tenant", { data: [], count: 0 }),
    availability: "unverified", inventory: "unsupported", bookingModuleEnabled: false };
}
describe("R2 bounded authoritative evidence", () => {
  it("distinguishes failure, no match, disabled, complete and unknown completeness", () => {
    expect(readResult("products", "t", { data: [], error: {} })).toMatchObject({ status: "unavailable", reason: "read_failed", total: null });
    expect(readResult("products", "t", { data: [], count: 0 })).toMatchObject({ status: "no_match", total: 0 });
    expect(readResult("products", "t", { data: products, count: 2 }, false)).toMatchObject({ status: "unavailable", reason: "module_disabled", records: [], total: null });
    expect(readResult("products", "t", { data: products })).toMatchObject({ status: "partial", total: null });
    expect(readResult("products", "t", { data: products, count: 2 }).status).toBe("complete");
  });
  it("uses exact DB count rather than the bounded context or invented count", async () => {
    const r = read(); r.products.total = 2000; r.products.status = "partial";
    expect((await exactBusinessAnswer(r, "Sa produkte keni?"))?.reply).toContain("2000 produkte aktive");
    expect((await exactBusinessAnswer(r, "Cili është produkti më i lirë?"))?.reply).toContain("vetëm një pjesë");
  });
  it("does not treat failed count as zero and never estimates an unknown count", async () => {
    const r = read(); r.products = readResult("products", "tenant", { data: null, error: {} });
    expect((await exactBusinessAnswer(r, "Sa produkte keni?"))?.reply).toContain("nuk do të thotë");
    r.products = readResult("products", "tenant", { data: products });
    expect((await exactBusinessAnswer(r, "Sa produkte keni?"))?.reply).toContain("Nuk munda");
  });
  it("renders current exact prices and extrema without a model", async () => {
    const r = read();
    expect((await exactBusinessAnswer(r, "Sa kushton Paketa Parashkollore?"))?.reply).toContain("10 EUR");
    expect((await exactBusinessAnswer(r, "Cili është produkti më i lirë?"))?.presentedProducts?.map(p => p.id)).toEqual(["b"]);
    expect((await exactBusinessAnswer(r, "Cili është produkti më i shtrenjtë?"))?.presentedProducts?.map(p => p.id)).toEqual(["a"]);
  });
  it("refreshes prices and count after a changed authorized read", async () => {
    expect((await exactBusinessAnswer(read(), "Sa produkte keni?"))?.reply).toContain("2 produkte");
    const updated = read([{ ...products[0], price_amount: 99 }]);
    expect((await exactBusinessAnswer(updated, "Sa produkte keni?"))?.reply).toContain("1 produkte");
    expect((await exactBusinessAnswer(updated, "Sa kushton Libri?"))?.reply).toContain("99 EUR");
  });
  it.each([null, undefined, NaN])("does not invent a missing/invalid price %s", async price_amount => {
    const r = read([{ ...products[0], price_amount }]);
    expect((await exactBusinessAnswer(r, "Sa kushton Libri?"))?.reply).toContain("nuk është i përcaktuar");
    expect((await exactBusinessAnswer(r, "Cili është produkti më i lirë?"))?.reply).toContain("Nuk mund");
  });
  it("does not convert currencies or silently resolve tied prices/names", async () => {
    expect((await exactBusinessAnswer(read([products[0], { ...products[1], currency: "ALL" }]), "Cili është produkti më i lirë?"))?.reply).toContain("monedhat");
    const r = read(products.map(p => ({ ...p, price_amount: 10 })));
    expect((await exactBusinessAnswer(r, "Cili është produkti më i lirë?"))?.presentedProducts).toHaveLength(2);
    expect((await exactBusinessAnswer(read([{ ...products[0], name: "Libri A" }, { ...products[1], name: "Libri B" }]), "Sa kushton Libri?"))?.reply).toContain("një produkt ose shërbim të vetëm");
  });
  it("service price modes, duration, booking configuration and slots are distinct", async () => {
    const r = read();
    expect((await exactBusinessAnswer(r, "Sa kushton Konsulta?"))?.reply).toContain("nga 30 ALL");
    expect((await exactBusinessAnswer(r, "Sa zgjat Konsulta?"))?.reply).toContain("45 min");
    expect((await exactBusinessAnswer(r, "Çfarë shërbimesh keni?"))?.reply).toContain("nuk konfirmon termine");
    r.services.records[0].price_mode = "request";
    expect((await exactBusinessAnswer(r, "Sa kushton Konsulta?"))?.reply).not.toContain("30 ALL");
    const projected = (await projectBusinessGrounding(r, "Konsulta"));
    expect(projected).toMatchObject({ bookingModuleEnabled: false, availability: "unverified", services: { records: [{ booking_enabled: false }] } });
    expect(renderPriceSlots("[[price:s]]", [{ ...r.services.records[0], price_mode: "from" }])).toContain("30 ALL");
    expect(renderPriceSlots("[[price:s]]", r.services.records)).not.toContain("30 ALL");
  });
  it("labels unsupported inventory without pretending catalog activation proves stock", async () => {
    expect((await exactBusinessAnswer(read(), "A keni Libri në stok?"))?.reply).toContain("Nuk kam burim të verifikuar");
  });
  it("limits context, prioritizes verified IDs, and carries total/provenance/partial status", async () => {
    const r = read(Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `Product ${i}`, description: "x".repeat(4000) })));
    const projected = (await projectBusinessGrounding(r, "Tell me about it", { kind: "product", id: "59" }));
    expect(projected.products).toMatchObject({ status: "partial", reason: "context_limit", total: 60, businessId: "tenant", source: "products" });
    expect(projected.products.records).toHaveLength(12);
    expect(projected.products.records[0].id).toBe("59");
    expect(projected.products.records[0].description).toHaveLength(600);
    expect(r.products.records[0].description).toHaveLength(4000);
  });
  it("excludes zero relevance and service mirrors; retains conflicting relevant policy provenance", async () => {
    const r = read();
    r.knowledge = readResult("knowledge_entries", "tenant", { data: [
      { id: "k1", title: "Refund", body: "Refund within 10 days" },
      { id: "k2", title: "Refund", body: "Refund within 20 days" },
      { id: "k3", title: "Shipping", body: "Unrelated delivery" },
      { id: "k4", title: "Refund", body: "Stale service price", intent_key: "service" },
    ], count: 4 });
    expect((await rankKnowledge(r.knowledge.records, "quantum physics"))).toEqual([]);
    expect((await rankKnowledge([{ title: "Other topic", body: "Refund" }], "refund quantum physics chemistry astronomy geology history science medicine"))).toEqual([]);
    const result = (await projectBusinessGrounding(r, "What is the refund policy?"));
    expect(result.knowledge.records.map(k => k.id)).toEqual(["k1", "k2"]);
    expect(result.knowledge.status).toBe("partial"); // no guessed winner/full policy
    expect((await projectBusinessGrounding(r, "Discount policy?")).knowledge.status).toBe("no_match");
  });
  it("module OFF cannot expose current facts, counts or price comparisons", async () => {
    const r = read(); r.products = readResult("products", "tenant", { data: products, count: 2 }, false);
    expect((await exactBusinessAnswer(r, "Sa produkte keni?"))?.reply).toContain("çaktivizuar");
    expect((await projectBusinessGrounding(r, "Libri")).products.records).toEqual([]);
  });
});

it("read adapter keeps tenant/active filters and exact count, never invokes a write or a disabled module", async () => {
  const calls: { table: string; filters: unknown[][]; select?: unknown[]; limit?: number }[] = [];
  const from = vi.fn((table: string) => {
    const call = { table, filters: [] as unknown[][], select: undefined as unknown[] | undefined, limit: undefined as number | undefined }; calls.push(call);
    const query = { select: (...args: unknown[]) => { call.select = args; return query; },
      eq: (...args: unknown[]) => { call.filters.push(args); return query; },
      neq: (...args: unknown[]) => { call.filters.push(["neq", ...args]); return query; }, order: () => query,
      limit: async (limit: number) => { call.limit = limit; return { data: products, count: 2000, error: null }; } };
    return query;
  });
  const r = await readBusinessGrounding({ from } as unknown as SupabaseClient, "synthetic-tenant", ["products"]);
  expect(calls.filter(c => c.table === "products")).toEqual([{ table: "products", filters: [["business_id", "synthetic-tenant"], ["is_active", true], ["neq", "availability", "sold"]], select: [expect.any(String), { count: "exact" }], limit: 1000 }]);
  // The business's own fields and variants are read for the same tenant only.
  for (const call of calls.filter(c => c.table !== "products")) {
    expect(["businesses", "product_variants"]).toContain(call.table);
    expect(call.filters[0]).toEqual([call.table === "businesses" ? "id" : "business_id", "synthetic-tenant"]);
  }
  expect(r.products).toMatchObject({ status: "partial", total: 2000, businessId: "synthetic-tenant" });
  expect(r.services).toMatchObject({ status: "unavailable", reason: "module_disabled" });
});

it("gives the agent an item's own fields in words and hides sold items", async () => {
  const rows = [{ id: "p1", name: "Apartament 2+1", price_amount: 120000, currency: "EUR", item_kind: "property",
    attributes: { deal: "sale", city: "Tiranë", size_m2: 95, rooms: "2+1" }, availability: "reserved" }];
  const filters: unknown[][] = [];
  const query: Record<string, unknown> = {};
  Object.assign(query, { select: () => query, eq: () => query, neq: (...args: unknown[]) => { filters.push(args); return query; }, order: () => query,
    limit: async () => ({ data: rows, count: 1, error: null }) });
  const r = await readBusinessGrounding({ from: () => query } as unknown as SupabaseClient, "t", ["products"]);
  expect(filters).toContainEqual(["availability", "sold"]);
  expect(r.products.records[0]).toMatchObject({ details: "Shitje apo qira: Shitje; Qyteti: Tiranë; Sipërfaqja: 95 m²; Dhomat: 2+1", availability: "reserved" });
  expect(r.products.records[0]).not.toHaveProperty("attributes");
});

it("gives a product whose variants differ in price their real range, not one from-price per piece", async () => {
  // Zana Store, 2026-12-10: "from 2200 ALL per piece" was quoted for every format, A3 at 2700 included.
  const tables: Record<string, unknown> = {
    products: { data: [{ id: "p1", name: "Puzzle", price_amount: 2200, price_mode: "from", price_unit: "copë", currency: "ALL", item_kind: "product" }], count: 1, error: null },
    businesses: { data: { product_fields: [{ key: "format", label: "Formati", type: "select", variant: true }] }, error: null },
    product_variants: { data: [{ product_id: "p1", options: { format: "A4 - 24 copëza" }, price_amount: 2200, is_active: true }, { product_id: "p1", options: { format: "A3 - 48 copëza" }, price_amount: 2700, is_active: true }], error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query,
      limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const r = await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"]);
  expect(r.products.records[0]).toMatchObject({ price_mode: "range", price_amount: 2200, price_max: 2700, variants: "Formati A4 - 24 copëza: 2200 ALL; Formati A3 - 48 copëza: 2700 ALL" });
});

it("groups the variants with one price, and in another currency apart where that currency's price differs", async () => {
  // Zana Store, 2026-12-17: the same question listed each 2200 ALL puzzle on its own line in 2 of 3 replies.
  const variant = (format: string, price: number, eur: number) => ({ product_id: "p1", options: { format }, sku: null, price_amount: price, other_prices: { EUR: eur }, is_active: true });
  const tables: Record<string, unknown> = {
    products: { data: [{ id: "p1", name: "Puzzle", price_amount: 2200, price_mode: "from", currency: "ALL", item_kind: "product" }], count: 1, error: null },
    businesses: { data: { product_fields: [{ key: "format", label: "Formati", type: "select", variant: true }] }, error: null },
    product_variants: { data: [variant("A4 - 24", 2200, 23), variant("A4 - 54", 2200, 23), variant("A4 - 96", 2200, 24), variant("A3 - 48", 2700, 28)], error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const product = (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  expect(product).toMatchObject({
    variants: "Formati [A4 - 24 | A4 - 54 | A4 - 96] (#1): 2200 ALL; Formati A3 - 48: 2700 ALL",
    otherCurrencies: "EUR: Formati [A4 - 24 | A4 - 54] (#2): 23; Formati A4 - 96: 24; Formati A3 - 48: 28",
    variantPrices: { "A4 - 24": 2200, "A4 - 54": 2200, "A4 - 96": 2200, "A3 - 48": 2700, "#1": 2200 },
    otherCurrencyPrices: { EUR: { price: 23, price_max: 28, variants: { "A4 - 24": 23, "A4 - 54": 23, "A4 - 96": 24, "A3 - 48": 28, "#2": 23 } } },
  });
  expect(renderPriceSlots("A4, 24, 54 ose 96 copëza: [[price:p1:#1]]; 96: [[price:p1:A4 - 96]]", [product])).toBe("A4, 24, 54 ose 96 copëza: 2200 ALL; 96: 2200 ALL");
});

describe("a price slot in another currency", () => {
  // Zana Store, 2026-12-19: asked in Serbian for the price list in euro, the agent said "here are the prices in euro"
  // and gave lek: the slot wrote only the product's own currency, though every puzzle has its own euro price.
  const variant = (format: string, price: number, eur?: number) => ({ product_id: "p1", options: { format }, sku: null, price_amount: price, ...(eur === undefined ? {} : { other_prices: { EUR: eur } }), is_active: true });
  const productWith = async (variants: unknown[], product: Record<string, unknown> = {}) => {
    const tables: Record<string, unknown> = {
      products: { data: [{ id: "p1", name: "Puzzle", price_amount: 2200, price_mode: "from", currency: "ALL", item_kind: "product", ...product }], count: 1, error: null },
      businesses: { data: { product_fields: [{ key: "format", label: "Formati", type: "select", variant: true }] }, error: null },
      product_variants: { data: variants, error: null },
    };
    const from = (table: string) => {
      const query: Record<string, unknown> = {};
      Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
      return query;
    };
    return (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  };
  const zana = () => productWith([variant("32×22 - 24", 2200, 25), variant("32×22 - 54", 2200, 25), variant("40×30 - 48", 2700, 30), variant("40×30 - 108", 2700, 30)]);

  it("writes the business's own price in that currency for an entry, a variant and the product", async () => {
    const product = await zana();
    expect(product.otherCurrencies).toBe("EUR: Formati [32×22 - 24 | 32×22 - 54] (#3): 25; Formati [40×30 - 48 | 40×30 - 108] (#4): 30");
    expect(renderPriceSlots("• 32×22: [[price@EUR:p1:#3]]\n• 40×30: [[price@EUR:p1:#4]]", [product])).toBe("• 32×22: 25 EUR\n• 40×30: 30 EUR");
    // The product's own slot, a range, only where the owner chose it (two prices are otherwise given each one).
    const ranged = { ...product, priceDisplay: "range" as const };
    expect(renderPriceSlots("108: [[price@EUR:p1:40×30 - 108]]; nga [[price@EUR:p1]]", [ranged])).toBe("108: 30 EUR; nga 25–30 EUR");
    expect(renderPriceSlots("[[price @ eur : p1 : #3]]", [product])).toBe("25 EUR");
    // The slot without a currency is unchanged.
    expect(renderPriceSlots("[[price:p1:#1]] / [[price:p1]]", [ranged])).toBe("2200 ALL / 2200–2700 ALL");
    expect(renderPriceSlots("[[price@ALL:p1:#2]]", [product])).toBe("2700 ALL");
  });

  it("says equal amounts listed one after another once, in that currency too", async () => {
    const product = await zana();
    expect(renderPriceSlots("24 ose 54: [[price@EUR:p1:32×22 - 24]], [[price@EUR:p1:32×22 - 54]]", [product])).toBe("24 ose 54: 25 EUR");
  });

  it("refuses, never converts, a price the business has not set in that currency", async () => {
    const product = await zana();
    // An entry name from the product's own currency is not one of the euro entries: refused, not priced.
    expect(renderPriceSlots("[[price@EUR:p1:#1]]", [product])).toBe(UNVERIFIED_SLOTS.price);
    expect(renderPriceSlots("[[price@USD:p1]]", [product])).toBe(UNVERIFIED_SLOTS.price);
    expect(renderPriceSlots("[[price@USD:p1:32×22 - 24]]", [product])).toBe(UNVERIFIED_SLOTS.price);
    // One variant without a euro price: the others keep theirs, but the product has no euro price of its own.
    const partial = await productWith([variant("32×22 - 24", 2200, 25), variant("40×30 - 48", 2700)]);
    expect(partial.otherCurrencies).toBe("EUR: Formati 32×22 - 24: 25");
    expect(renderPriceSlots("[[price@EUR:p1:32×22 - 24]]", [partial])).toBe("25 EUR");
    expect(renderPriceSlots("[[price@EUR:p1:40×30 - 48]]", [partial])).toBe(UNVERIFIED_SLOTS.price);
    expect(renderPriceSlots("[[price@EUR:p1]]", [partial])).toBe(UNVERIFIED_SLOTS.price);
  });

  it("gives a product without variants its own price in that currency", async () => {
    const product = await productWith([], { price_amount: 3500, price_mode: "fixed", other_prices: { EUR: 38 } });
    expect(product).toMatchObject({ otherCurrencies: "EUR: 38", otherCurrencyPrices: { EUR: { price: 38 } } });
    expect(renderPriceSlots("[[price@EUR:p1]] ose [[price:p1]]", [product])).toBe("38 EUR ose 3500 ALL");
  });
});

it("gives the agent the business's own fields and each variant with its price", async () => {
  const tables: Record<string, unknown> = {
    products: { data: [{ id: "p1", name: "Libri", price_amount: 500, currency: "ALL", item_kind: "product", attributes: { druri: "Ah" } }], count: 1, error: null },
    businesses: { data: { product_fields: [{ key: "druri", label: "Druri", type: "text" }, { key: "gjatesia", label: "Gjatësia", type: "select", variant: true }] }, error: null },
    product_variants: { data: [{ product_id: "p1", options: { gjatesia: "80 cm" }, sku: "D80", price_amount: null, is_active: true }, { product_id: "p1", options: { gjatesia: "120 cm" }, sku: "D120", price_amount: 800, is_active: true }], error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query,
      limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const r = await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"]);
  expect(r.products.records[0]).toMatchObject({ details: "Druri: Ah", variants: "Gjatësia 80 cm: 500 ALL; Gjatësia 120 cm: 800 ALL" });
  expect((await exactBusinessAnswer(r, "Sa kushton Libri?"))?.reply).toContain("120 cm: 800 ALL");
});

describe("counted stock in the agent's catalog", () => {
  const grounding = async (display: string, product: Record<string, unknown>, variants: unknown[] = []) => {
    const tables: Record<string, unknown> = {
      products: { data: [{ id: "p1", name: "Libri", price_amount: 500, currency: "ALL", item_kind: "product", attributes: {}, source: "manual", ...product }], count: 1, error: null },
      businesses: { data: { product_fields: [{ key: "gjatesia", label: "Gjatësia", type: "select", variant: true }],
        stock_settings: { deduct: "confirmed", display, defaultMode: "off", lowThreshold: 3 } }, error: null },
      product_variants: { data: variants, error: null },
    };
    const from = (table: string) => {
      const query: Record<string, unknown> = {};
      Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query,
        limit: async () => tables[table], maybeSingle: async () => tables[table] });
      return query;
    };
    return (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  };
  it("passes only in stock or out of stock, never the raw count, whatever an old stored display setting says", async () => {
    const plain = await grounding("availability", { stock_mode: "tracked", stock_quantity: 2 });
    expect(plain).toMatchObject({ stock: "në gjendje" });
    expect(plain).not.toHaveProperty("stock_quantity");
    expect(plain).not.toHaveProperty("stock_mode");
    expect((await grounding("low", { stock_mode: "tracked", stock_quantity: 2 })).stock).toBe("në gjendje");
    expect((await grounding("exact", { stock_mode: "tracked", stock_quantity: 12 })).stock).toBe("në gjendje");
    expect((await grounding("exact", { stock_mode: "tracked", stock_quantity: 0 })).stock).toBe("ka mbaruar");
  });
  it("says nothing about stock that is not counted here", async () => {
    expect(await grounding("exact", { stock_mode: "off", stock_quantity: null })).not.toHaveProperty("stock");
    expect(await grounding("exact", { stock_mode: "tracked", stock_quantity: 5, source: "linked" })).not.toHaveProperty("stock");
  });
  it("marks each counted choice and the product only when every choice is out", async () => {
    const variants = [
      { product_id: "p1", options: { gjatesia: "80 cm" }, sku: null, price_amount: null, is_active: true, stock_quantity: 0 },
      { product_id: "p1", options: { gjatesia: "120 cm" }, sku: null, price_amount: 800, is_active: true, stock_quantity: 4 },
    ];
    const some = await grounding("availability", { stock_mode: "tracked", stock_quantity: null }, variants);
    expect(some.variants).toBe("Gjatësia 80 cm: 500 ALL (ka mbaruar); Gjatësia 120 cm: 800 ALL (në gjendje)");
    expect(some.stock).toBe("në gjendje vetëm për disa zgjedhje");
    const none = await grounding("availability", { stock_mode: "tracked", stock_quantity: null }, variants.map(v => ({ ...v, stock_quantity: 0 })));
    expect(none.stock).toBe("ka mbaruar");
  });
});

it("gives the agent a website product's paid extras with their price and the variants they are for", async () => {
  const tables: Record<string, unknown> = {
    products: { data: [{ id: "p1", name: "Foto në Puzzle", price_amount: 1800, price_mode: "from", currency: "ALL", item_kind: "product", attributes: {}, source: "linked",
      external_spec: { version: 2, options: [], fields: [], addons: [{ id: "base", name: "Bazë mbështetëse", price: 400, appliesToVariants: ["a4"] }, { id: "box", name: "Kuti", price: 200 }] } }], count: 1, error: null },
    businesses: { data: { product_fields: [] }, error: null },
    product_variants: { data: [{ product_id: "p1", external_id: "a4", options: { format: "A4 - 24 copëza" }, sku: null, price_amount: 1800, is_active: true },
      { product_id: "p1", external_id: "a3", options: { format: "A3 - 48 copëza" }, sku: null, price_amount: 2700, is_active: true }], error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query,
      limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const r = await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"]);
  expect(r.products.records[0]).toMatchObject({ extras: "Bazë mbështetëse: +400 ALL (vetëm për A4 - 24 copëza); Kuti: +200 ALL" });
  expect(r.products.records[0]).not.toHaveProperty("external_spec");
});

describe("what the customer chooses or gives besides the variants", () => {
  const readOne = async (product: Record<string, unknown>, fields: unknown[] = [], variants: unknown[] = []) => {
    const tables: Record<string, unknown> = {
      products: { data: [{ id: "p1", name: "Artikull", price_amount: 10, price_mode: "fixed", currency: "EUR", item_kind: "product", attributes: {}, ...product }], count: 1, error: null },
      businesses: { data: { product_fields: fields }, error: null }, product_variants: { data: variants, error: null },
    };
    const from = (table: string) => {
      const query: Record<string, unknown> = {};
      Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
      return query;
    };
    return (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  };

  it("reads a linked product's other choices and fields, without its variants and the business's own outputs", async () => {
    const product = await readOne({ source: "linked", external_spec: { version: 2, addons: [],
      options: [{ key: "size", label: "Masa", required: true, affectsPrice: true, values: [{ id: "s", name: "S" }] },
        { key: "motif", label: "Motivi", required: false, affectsPrice: false, values: [{ id: "1", name: "Deti" }, { id: "2", name: "Mali" }] }],
      fields: [{ key: "note", label: "Teksti", type: "text", appliesTo: "item", required: true }, { key: "proof", label: "Dizajni", type: "photo", role: "output", appliesTo: "item", required: false },
        { key: "wrap", label: "Paketimi", type: "choice", appliesTo: "order", required: false, values: [{ id: "x", name: "Kuti" }] }] } },
    [], [{ product_id: "p1", external_id: "s", options: { size: "S" }, sku: null, price_amount: 10, is_active: true }]);
    expect(product.personalization).toEqual([{ label: "Motivi", type: "select", required: false, values: ["Deti", "Mali"] }, { label: "Teksti", type: "text", required: true }]);
  });

  it("calls a linked product's variants what the website calls them, also when another product uses the same code", async () => {
    const variants = [{ product_id: "p1", external_id: "2", options: { format: "2" }, sku: null, price_amount: 1200, other_prices: { EUR: 13 }, is_active: true }];
    const named = (label: string, fields: unknown[] = []) => readOne({ source: "linked", currency: "ALL", external_spec: { version: 2, addons: [], fields: [],
      options: [{ key: "format", label, required: true, affectsPrice: true, values: [{ id: "2", name: "2" }] }] } }, fields, variants);
    expect(await named("Masa")).toMatchObject({ variants: "Masa 2: 1200 ALL", otherCurrencies: "EUR: Masa 2: 13", variantPrices: { "2": 1200 } });
    expect((await named("Formati")).variants).toBe("Formati 2: 1200 ALL");
    expect((await named("Masa", [{ key: "format", label: "Formati", type: "select", variant: true, options: ["2"] }])).variants).toBe("Masa 2: 1200 ALL");
  });

  it("reads a manual product's customer questions the owner turned on for it, and nothing for a plain product", async () => {
    const fields = [{ key: "shiriti", label: "Shiriti", type: "select", ask: true, options: ["I kuq", "I bardhë"] }, { key: "kartolina", label: "Teksti i kartolinës", type: "text", ask: true }];
    expect((await readOne({ source: "manual", attributes: { shiriti: true } }, fields)).personalization).toEqual([{ label: "Shiriti", type: "select", required: true, values: ["I kuq", "I bardhë"] }]);
    expect(await readOne({ source: "manual" }, fields)).not.toHaveProperty("personalization");
  });
});

it("says how each product and unbooked service is sold: its own way, else the business's", async () => {
  const product = (id: string, selling: unknown = null) => ({ id, name: id, price_amount: 10, price_mode: "fixed", currency: "EUR", item_kind: "product", attributes: {}, agent_orders: false, selling });
  const tables: Record<string, unknown> = {
    products: { data: [product("inherits"), product("own", { primary: "chat", secondary: "website", link: "https://dyqani.test/own" }), product("link", { primary: null, link: "https://dyqani.test/link" })], count: 3, error: null },
    businesses: { data: { product_fields: [], selling: { primary: "website", secondary: "shop", link: "https://dyqani.test/" } }, error: null }, product_variants: { data: [], error: null },
    booking_services: { data: [{ id: "s1", name: "Riparim", booking_enabled: false }, { id: "s2", name: "Takim", booking_enabled: true }], count: 2, error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const read = await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products", "services"]);
  expect(read.products.records.map(p => p.selling)).toEqual([{ primary: "website", secondary: "shop", link: "https://dyqani.test/" },
    { primary: "chat", secondary: "website", link: "https://dyqani.test/own" }, { primary: "website", secondary: "shop", link: "https://dyqani.test/link" }]);
  // The way says it all: "information only" would tell the reply to offer the staff instead.
  expect(read.products.records.every(p => p.ordering === undefined)).toBe(true);
  expect(read.services.records.map(s => s.selling?.primary)).toEqual(["website", undefined]);
});

describe("the prices of a product whose variants differ in price", () => {
  // Zana Store, 2026-12-19: a shared puzzle post and "sa kushton nje" got "Puzzle me Personazhe – 2200–2700 Lek" for
  // two formats of 2200 and 2700: the product's own slot writes a range that hides what each format costs.
  const variant = (format: string, price: number) => ({ product_id: "p1", options: { format }, sku: null, price_amount: price, is_active: true });
  const productWith = async (variants: unknown[], product: Record<string, unknown> = {}) => {
    const tables: Record<string, unknown> = {
      products: { data: [{ id: "p1", name: "Puzzle", price_amount: 2200, price_mode: "from", currency: "ALL", item_kind: "product", ...product }], count: 1, error: null },
      businesses: { data: { product_fields: [{ key: "format", label: "Formati", type: "select", variant: true }] }, error: null },
      product_variants: { data: variants, error: null },
    };
    const from = (table: string) => {
      const query: Record<string, unknown> = {};
      Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
      return query;
    };
    return (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  };
  const formats = (prices: number[]) => prices.flatMap((price, index) => [variant(`F${index} - a`, price), variant(`F${index} - b`, price)]);

  it("gives each price up to three, whatever the owner chose, and refuses the product's range", async () => {
    for (const chosen of [null, "range", "each"]) {
      const product = await productWith(formats([2200, 2700]), { variant_price_display: chosen });
      expect(product.priceDisplay).toBe("each");
      expect(renderPriceSlots("Puzzle: [[price:p1]]", [product])).toBe(`Puzzle: ${UNVERIFIED_SLOTS.price}`);
      expect(renderPriceSlots("32×22: [[price:p1:#1]]; 40×30: [[price:p1:#2]]", [product])).toBe("32×22: 2200 ALL; 40×30: 2700 ALL");
    }
    expect((await productWith(formats([1000, 2000, 3000]))).priceDisplay).toBe("each");
  });

  it("above three prices follows the owner's choice, a range by default", async () => {
    const four = formats([1000, 2000, 3000, 4000]);
    const automatic = await productWith(four);
    expect(automatic.priceDisplay).toBe("range");
    expect(renderPriceSlots("Nga [[price:p1]]; F3: [[price:p1:F3 - a]]", [automatic])).toBe("Nga 1000–4000 ALL; F3: 4000 ALL");
    const each = await productWith(four, { variant_price_display: "each" });
    expect(each.priceDisplay).toBe("each");
    expect(renderPriceSlots("[[price:p1]]", [each])).toBe(UNVERIFIED_SLOTS.price);
  });

  it("leaves alone a product whose variants share one price, and one without variants", async () => {
    const one = await productWith(formats([2200]));
    expect(one.priceDisplay).toBeUndefined();
    expect(renderPriceSlots("[[price:p1]]", [one])).not.toBe(UNVERIFIED_SLOTS.price);
    expect((await productWith([])).priceDisplay).toBeUndefined();
  });

  it("counts only the variants on sale", async () => {
    const product = await productWith([...formats([1000, 2000, 3000]), { ...variant("F9", 9000), is_active: false }]);
    expect(product.priceDisplay).toBe("each");
  });
});

