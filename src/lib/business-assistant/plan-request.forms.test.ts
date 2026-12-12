import { beforeEach, expect, it, vi } from "vitest";

/**
 * Phase 4b through planRequest: an operation proposal with form "true" becomes a signed form (nothing prepared) when
 * composed answers and interactions are on; otherwise it is prepared exactly as before. The model's answers are test
 * data; no paid call.
 */
type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({ model: vi.fn(), tables: {} as Record<string, Row[]>, prepareOperation: vi.fn(), surfaces: true, events: [] as unknown[] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/settings/store", () => ({ settingsContext: async () => ({ stock: { deduct: false } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: [string, unknown][] = [];
  const result = () => { const data = (m.tables[table] ?? []).filter(row => filters.every(([k, v]) => row[k] === v)); return { data, count: data.length, error: null }; };
  const q = { select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q; }, is: () => q, gte: () => q, order: () => q, limit: () => q, ilike: () => q, in: () => q,
    returns: () => q, range: () => q, not: () => q, neq: () => q, or: () => q, lt: () => q, lte: () => q, gt: () => q,
    maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }), single: async () => ({ data: result().data[0] ?? null, error: null }), then: (ok: (r: unknown) => unknown) => Promise.resolve(result()).then(ok) };
  return q;
}, rpc: async () => ({ data: null, error: null }) }) }));
vi.mock("./report-surface", async original => ({ ...await original<typeof import("./report-surface")>(), assistantDisplay: async () => ({ surfaces: m.surfaces, analytics: false }) }));
vi.mock("./product-fields", async original => ({ ...await original<typeof import("./product-fields")>(), loadProductSetup: async () => { throw Error("unavailable"); } }));
vi.mock("@/lib/actions/operations/service", async original => ({ ...await original<typeof import("@/lib/actions/operations/service")>(), prepareOperation: m.prepareOperation }));
vi.mock("./readers", async original => ({ ...await original<typeof import("./readers")>(), trackQuietly: (e: unknown[]) => { m.events.push(...e); } }));
import { planRequest } from "./service";
import { verifyDescriptor } from "./interaction-descriptor";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const access = { businessId: "22222222-2222-4222-8222-222222222222", userId: "owner", modules: ["knowledge", "products"], catalogSource: "internal" as const };
const answer = (changes: { field: string; value: string }[]) =>
  ({ status: "completed", output_text: JSON.stringify({ action: "operation", id: null, message: "Plotëso të dhënat e produktit.", planRelation: null, choices: [], automation: null, changes }) });
const operation = (key: string, input: unknown, form = true) => [{ field: "key", value: key }, { field: "input", value: JSON.stringify(input) }, ...(form ? [{ field: "form", value: "true" }] : [])];

beforeEach(() => {
  vi.clearAllMocks(); m.events = []; m.surfaces = true;
  vi.stubEnv("OPENAI_API_KEY", "synthetic-key"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "synthetic-test-key"); vi.stubEnv("ASSISTANT_INTERACTIONS", "on");
  m.tables = { products: [{ id: PRODUCT, business_id: access.businessId, name: "Bluza", description: null, sku: null, price_amount: 1500, currency: "EUR", is_active: true, archived_at: null, updated_at: "2026-12-10T09:00:00Z" }] };
  m.prepareOperation.mockImplementation(async (_b: string, _u: string, key: string, input: Row) => ({ version: 1, key, input, snapshot: {}, requestId: "r", preview: { title: "x", subject: "y", fields: [] } }));
});

it("a new product with several details missing: a signed form with the model's suggestion, nothing prepared", async () => {
  m.model.mockResolvedValueOnce(answer(operation("product.create", { name: "Puzzle me foto" })));
  const result = await planRequest(access, "Dua të krijoj një produkt të ri", []);
  expect(result.token).toBeUndefined();
  expect(m.prepareOperation).not.toHaveBeenCalled();
  expect(result.form).toMatchObject({ kind: "form", operation: "product.create", fields: expect.arrayContaining([expect.objectContaining({ key: "name", value: "Puzzle me foto", required: true })]) });
  expect(result.form?.fields.find(f => f.key === "currency")?.options?.map(o => o.value)).toEqual(["ALL", "EUR"]);
  expect(verifyDescriptor("form", access.businessId, result.form as never)).toBe(true);
  expect(m.events).toContainEqual(expect.objectContaining({ capability: "assistant.operation_form", point: "offered" }));
  // The reply stores the form as a surface (history shows it read-only): the protocol's own form, with no signature or ticket.
  const surface = result.blocks?.[0] as { root: string; data: Record<string, { shape: string; operation: string; fields: { key: string; type: string; currencyField?: string }[] }> } | undefined;
  expect(surface?.root).toBe("form");
  const form = Object.values(surface!.data)[0];
  expect(form).toMatchObject({ shape: "form", operation: "product.create" });
  expect(form.fields.find(f => f.key === "price_amount")).toMatchObject({ type: "money", currencyField: "currency" });
  expect(form.fields.find(f => f.key === "currency")?.type).toBe("currency");
  expect(JSON.stringify(result.blocks)).not.toMatch(/signature|token/);
});

it("editing a product: the form holds its current values and targets only this business's record", async () => {
  m.model.mockResolvedValueOnce(answer(operation("product.edit", { id: PRODUCT, price_amount: 1200 })));
  const result = await planRequest(access, "Ndrysho çmimin e bluzës", []);
  expect(result.form).toMatchObject({ operation: "product.edit", target: PRODUCT });
  expect(result.form?.fields.find(f => f.key === "price_amount")?.value).toBe(1200);
  expect(result.form?.fields.find(f => f.key === "name")?.value).toBe("Bluza");
  // A product of another business: no form; the proposal is prepared as before (the writer refuses it there).
  m.model.mockResolvedValueOnce(answer(operation("product.edit", { id: "33333333-3333-4333-8333-333333333333", price_amount: 1 })));
  const foreign = await planRequest(access, "Ndrysho", []);
  expect(foreign.form).toBeUndefined();
  expect(m.prepareOperation).toHaveBeenCalled();
});

it("off (no composed answers, or interactions off), an excluded operation, or without form: prepared exactly as before", async () => {
  m.surfaces = false;
  m.model.mockResolvedValueOnce(answer(operation("product.create", { name: "Puzzle" })));
  expect((await planRequest(access, "Krijo", [])).form).toBeUndefined();
  m.surfaces = true; vi.stubEnv("ASSISTANT_INTERACTIONS", "off");
  m.model.mockResolvedValueOnce(answer(operation("product.create", { name: "Puzzle" })));
  expect((await planRequest(access, "Krijo", [])).form).toBeUndefined();
  vi.stubEnv("ASSISTANT_INTERACTIONS", "on");
  m.model.mockResolvedValueOnce(answer(operation("product.archive", { id: PRODUCT })));
  expect((await planRequest(access, "Arkivo", [])).form).toBeUndefined();
  m.model.mockResolvedValueOnce(answer(operation("product.create", { name: "Puzzle" }, false)));
  const plain = await planRequest(access, "Krijo", []);
  expect(plain.form).toBeUndefined();
  expect(plain.token).toEqual(expect.any(String));
  expect(m.prepareOperation).toHaveBeenCalledTimes(4);
});

it("without the module the form is not offered", async () => {
  m.model.mockResolvedValueOnce(answer(operation("knowledge.save", { title: "Orari" })));
  const result = await planRequest({ ...access, modules: ["products"] }, "Shto njohuri", []);
  expect(result.form).toBeUndefined();
});
