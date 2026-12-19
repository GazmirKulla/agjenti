import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/openai", () => ({ default: class {} }));
vi.mock("@/lib/ai/model-roles", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/ai/model-roles")>(), modelFor: () => "test" }));
vi.mock("@/lib/orchestration/version-store", () => ({ compileProcessVersion: () => [], loadCurrentLinearVersions: async () => [] }));
vi.mock("./context", () => ({ fieldPresentation: () => ({ label: null, missing: null }), loadConversationContext: async () => null }));

const { catalogDetails, checkCurrency, checkDiscount, checkItems, checkValue, collectedValues, mergePrefill, MAX_PREFILL_ITEMS } = await import("./form-prefill");
const { resolveContact } = await import("@/lib/customers/contact");

const product = "11111111-1111-4111-8111-111111111111";
const service = "22222222-2222-4222-8222-222222222222";
const input = { products: [{ id: product, name: "Fustan" }], services: [{ id: service, name: "Prerje" }], today: "2026-11-13" };

describe("checkValue", () => {
  it("keeps a country only as a code of the form's list", () => {
    expect(checkValue("country", "xk", input)).toBe("XK");
    expect(checkValue("country", "DE", input)).toBe("DE");
    // A name or an unknown code is not a choice of the list: the owner picks it.
    expect(checkValue("country", "Kosovë", input)).toBe("");
    expect(checkValue("country", "ZZ", input)).toBe("");
  });
  it("keeps only catalog products and services", () => {
    expect(checkValue("product_id", product, input)).toBe(product);
    expect(checkValue("product_id", "33333333-3333-4333-8333-333333333333", input)).toBe("");
    expect(checkValue("product_id", "Fustan", input)).toBe("");
    expect(checkValue("service_id", service, input)).toBe(service);
  });
  it("rejects past dates, bad times and bad quantities", () => {
    expect(checkValue("date", "2026-11-14", input)).toBe("2026-11-14");
    expect(checkValue("date", "2026-11-12", input)).toBe("");
    expect(checkValue("time", "17:30", input)).toBe("17:30");
    expect(checkValue("time", "5pm", input)).toBe("");
    expect(checkValue("quantity", "02", input)).toBe("2");
    expect(checkValue("quantity", "0", input)).toBe("");
    expect(checkValue("quantity", "dy", input)).toBe("");
    expect(checkValue("quantity", "0.5", input)).toBe("0.5");
    expect(checkValue("quantity", "12.250", input)).toBe("12.25");
    expect(checkValue("quantity", "0,5", input)).toBe("");
    expect(checkValue("quantity", "0.0001", input)).toBe("");
  });
  it("checks phones and emails and drops empty values", () => {
    expect(checkValue("phone", "+355 69 123 4567", input)).toBe("+355 69 123 4567");
    expect(checkValue("phone", "nuk e di", input)).toBe("");
    expect(checkValue("email", "ana@example.com", input)).toBe("ana@example.com");
    expect(checkValue("email", "ana@", input)).toBe("");
    expect(checkValue("name", "   ", input)).toBe("");
    expect(checkValue("name", 42, input)).toBe("");
  });
});

describe("mergePrefill", () => {
  it("prefers what the customer wrote and keeps what is known for the rest", () => {
    const result = mergePrefill({
      kind: "order",
      collected: { name: "ana.shop", phone: "", city: "Tiranë" },
      model: { name: { value: "Anila Hoxha", evidence: "jam Anila Hoxha" }, phone: { value: "0691234567", evidence: "0691234567" }, product_id: { value: product, evidence: "fustanin e zi" } },
    });
    expect(result.fields.name).toEqual({ value: "Anila Hoxha", source: "biseda", evidence: "jam Anila Hoxha" });
    expect(result.fields.city).toEqual({ value: "Tiranë", source: "agjenti", evidence: "" });
    expect(result.fields.phone?.source).toBe("biseda");
    expect(result.fields.product_id?.value).toBe(product);
    expect(result.missing).toEqual([]);
  });
  it("lists the required fields still missing and ignores fields of other forms", () => {
    const result = mergePrefill({ kind: "booking", collected: {}, model: { product_id: { value: product, evidence: "" }, date: { value: "2026-11-14", evidence: "nesër" } } });
    expect(result.fields.product_id).toBeUndefined();
    expect(result.fields.date?.value).toBe("2026-11-14");
    expect(result.missing).toEqual(["Shërbimi", "Ora", "Emri"]);
  });
});

describe("collectedValues", () => {
  it("starts from the resolved contact, not from one source", () => {
    const context = {
      // Older sources disagree; the resolved contact is what the forms use.
      profile: { name: "Ana", phone: "0670000000", email: null, city: null, address: null },
      customer: { linked: true, name: "Ana K.", phone: "0680000000", since: null },
      contact: resolveContact({
        crm: { values: { name: "Ana K.", phone: "0680000000" }, at: "2026-11-01T00:00:00Z" },
        order: { values: { name: "Ana", phone: "0691234567", city: "Tiranë" }, at: "2026-11-10T00:00:00Z" },
        agent: { values: { phone: "0670000000" }, at: null },
      }),
      forms: {
        order: { enabled: true, productId: product, productName: "Fustan", quantity: 2 },
        booking: { enabled: true, services: [], serviceId: null, date: "2026-11-20", time: null },
      },
    } as unknown as Parameters<typeof collectedValues>[0];
    expect(collectedValues(context, "order")).toMatchObject({ name: "Ana", phone: "0691234567", city: "Tiranë", product_id: product, quantity: "2" });
    expect(collectedValues(context, "booking")).toMatchObject({ date: "2026-11-20", service_id: "", time: "" });
  });
});

describe("an offer the model read from the conversation", () => {
  const conversation = "customer: Sa kushton?\nstaff: 2500 lekë, por për ty do marrësh 200 lekë më pak për copë\ncustomer: Ok, dua 2";
  const offer = { kind: "per_item", value: 200, product_id: product, evidence: "do marrësh 200 lekë më pak për copë" };
  it("is kept when its words are in the conversation and it is for the form's product", () => {
    expect(checkDiscount(offer, { conversation, productIds: [product] })).toEqual({ kind: "per_item", value: 200, evidence: offer.evidence });
    // The quote may differ in case and spacing; the product may be unnamed.
    expect(checkDiscount({ ...offer, product_id: "", evidence: "DO MARRËSH  200 lekë" }, { conversation, productIds: [product] })).toMatchObject({ value: 200 });
  });
  it("is dropped without words from the conversation, for another product, as none, or out of range", () => {
    expect(checkDiscount({ ...offer, evidence: "ulje 20%" }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount({ ...offer, evidence: "" }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount({ ...offer, product_id: service }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount({ ...offer, kind: "none" }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount({ ...offer, kind: "percent", value: 120 }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount({ ...offer, value: 0 }, { conversation, productIds: [product] })).toBeNull();
    expect(checkDiscount(null, { conversation, productIds: [product] })).toBeNull();
  });
});

describe("the order's items the model read", () => {
  const other = "33333333-3333-4333-8333-333333333333";
  const catalog = { ...input, products: [...input.products, { id: other, name: "Kornizë" }] };
  it("keeps every catalog item in its order, each with its own quantity and words", () => {
    expect(checkItems([
      { product_id: product, quantity: "1", evidence: "një me foton e djalit" },
      { product_id: product, quantity: "1", evidence: "një me foton e vajzës" },
      { product_id: other, quantity: "3", evidence: "3 korniza" },
    ], catalog)).toEqual([
      { product_id: product, quantity: "1", evidence: "një me foton e djalit" },
      { product_id: product, quantity: "1", evidence: "një me foton e vajzës" },
      { product_id: other, quantity: "3", evidence: "3 korniza" },
    ]);
  });
  it("drops items outside the catalog, keeps an item whose quantity is not valid without it, and stops at the limit", () => {
    expect(checkItems([
      { product_id: "44444444-4444-4444-8444-444444444444", quantity: "1", evidence: "" },
      { product_id: "Fustan", quantity: "1", evidence: "" },
      { product_id: product, quantity: "dy", evidence: "fustani" },
      { product_id: other, quantity: "0", evidence: "" },
      null, "x",
    ], catalog)).toEqual([{ product_id: product, quantity: "", evidence: "fustani" }, { product_id: other, quantity: "", evidence: "" }]);
    const many = Array.from({ length: 8 }, () => ({ product_id: product, quantity: "1", evidence: "" }));
    expect(checkItems(many, catalog)).toHaveLength(MAX_PREFILL_ITEMS);
    expect(checkItems(null, catalog)).toEqual([]);
    expect(checkItems({ product_id: product }, catalog)).toEqual([]);
  });
  it("keeps an offer for any of the order's products", () => {
    const conversation = "staff: kornizën ta lë 300 më lirë";
    const offer = { kind: "per_item", value: 300, product_id: other, evidence: "kornizën ta lë 300 më lirë" };
    expect(checkDiscount(offer, { conversation, productIds: [product, other] })).toMatchObject({ value: 300 });
    expect(checkDiscount(offer, { conversation, productIds: [product] })).toBeNull();
  });
});

describe("catalogDetails", () => {
  it("gives the model what tells products apart: description and declared choices", () => {
    const spec = { options: [{ key: "theme", label: "Tema", values: [{ id: "a", name: "Sportists" }, { id: "b", name: "Frozen" }] },
      { key: "format", label: "Formati", values: [] }] };
    expect(catalogDetails("Puzzle  druri\nme personazhin", spec)).toEqual({
      description: "Puzzle druri me personazhin", choices: [{ label: "Tema", values: ["Sportists", "Frozen"] }] });
    expect(catalogDetails(null, null)).toEqual({});
    expect(catalogDetails("", { options: "x" })).toEqual({});
  });
});

describe("checkCurrency", () => {
  const lekAndEuro = { currency: "ALL", currencies: ["EUR"] };
  const conversation = "klienti: Puzzle për djalin, qata tparen 25e, me spiderman\nklienti: Ferizaj";
  const kosovo = { value: "XK", source: "biseda" as const, evidence: "Ferizaj" };
  it("keeps the currency the conversation shows, with its words", () => {
    expect(checkCurrency({ value: "eur", evidence: "25e" }, { conversation, products: [lekAndEuro] })).toEqual({ value: "EUR", source: "biseda", evidence: "25e" });
  });
  it("takes the delivery country's currency when the conversation does not show one (Kosovo pays in euro)", () => {
    expect(checkCurrency({ value: "", evidence: "" }, { conversation, products: [lekAndEuro], country: kosovo })).toEqual({ value: "EUR", source: "biseda", evidence: "Ferizaj" });
  });
  it("drops words that are not in the conversation, and a currency a product has no price in", () => {
    expect(checkCurrency({ value: "EUR", evidence: "30 euro" }, { conversation, products: [lekAndEuro] })).toBeNull();
    expect(checkCurrency({ value: "CHF", evidence: "25e" }, { conversation, products: [lekAndEuro], country: kosovo })).toEqual({ value: "EUR", source: "biseda", evidence: "Ferizaj" });
    expect(checkCurrency({ value: "EUR", evidence: "25e" }, { conversation, products: [lekAndEuro, { currency: "ALL", currencies: [] }] })).toBeNull();
  });
  it("gives nothing when there is only one currency to order in, or an unknown product", () => {
    expect(checkCurrency({ value: "EUR", evidence: "25e" }, { conversation, products: [{ currency: "ALL", currencies: [] }], country: kosovo })).toBeNull();
    expect(checkCurrency({ value: "EUR", evidence: "25e" }, { conversation, products: [lekAndEuro, null] })).toBeNull();
    expect(checkCurrency(null, { conversation, products: [lekAndEuro], country: { value: "AL", source: "biseda", evidence: "Tiranë" } })).toEqual({ value: "ALL", source: "biseda", evidence: "Tiranë" });
  });
});
