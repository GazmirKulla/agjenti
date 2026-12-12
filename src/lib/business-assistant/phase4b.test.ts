import { beforeEach, expect, it, vi } from "vitest";

/**
 * Phase 4b: the calculation reader keeps verified and hypothetical numbers apart and reads the verified ones itself;
 * forms are metadata over the operations' own catalog fields; descriptors are signed for one business.
 */
const m = vi.hoisted(() => ({ tables: {} as Record<string, { data: unknown; error: unknown }>, calls: [] as unknown[][], runAnalytics: vi.fn(), operationActor: vi.fn(), events: vi.fn() }));
function chain(table: string) {
  const q: Record<string, unknown> = {};
  for (const name of ["select", "eq", "is", "limit", "in", "order"]) q[name] = (...args: unknown[]) => { m.calls.push([table, name, ...args]); return q; };
  for (const name of ["insert", "update", "upsert", "delete"]) q[name] = () => { throw new Error("reader_wrote"); };
  q.maybeSingle = () => Promise.resolve(m.tables[table] ?? { data: null, error: null });
  return q;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: chain, rpc: () => { throw new Error("no rpc"); } }) }));
vi.mock("./analytics/executor", () => ({ runAnalytics: m.runAnalytics }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: m.operationActor }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));

import { readCalculation } from "./calculation-reader";
import { newReaderTurn, readerArgs, runReader } from "./readers";
import { formInput, FORM_FIELDS, operationForm } from "./operation-forms";
import { operationCatalog } from "@/lib/actions/operations/catalog";
import { signDescriptor, verifyDescriptor } from "./interaction-descriptor";
import { Dataset } from "@/lib/presentation/protocol";
import type { Access } from "./ticket";

const BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333", PRODUCT = "44444444-4444-4444-8444-444444444444";
const scope = { businessId: BUSINESS, userId: "u", modules: ["products", "orders"], slug: "zana", catalogSource: "internal" };
const product = { id: PRODUCT, name: "Puzzle", price_amount: 2200, currency: "ALL", price_mode: "fixed", archived_at: null, updated_at: "2026-12-10T10:00:00Z" };
const reading = (total: unknown, complete = true) => ({ status: "read", ms: 1, period: {}, built: { fact: { total }, complete, reasons: [], datasets: [], mainId: "x" } });
beforeEach(() => {
  m.tables = {}; m.calls = [];
  for (const f of [m.runAnalytics, m.operationActor, m.events]) f.mockReset();
  m.operationActor.mockResolvedValue({ userId: "u" }); m.events.mockResolvedValue(undefined);
  vi.stubEnv("ASSISTANT_INTERACTIONS", "on"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-secret-key-for-signatures");
});

it("discount on a product: the stored price is verified (the model's number for it is not used), the percent hypothetical", async () => {
  m.tables.products = { data: product, error: null };
  const out = await readCalculation(scope, { calculator: "discount", product_id: PRODUCT, percent: 15, price: 9999 } as never);
  expect(out.status).toBe("read");
  expect(out.calculation).toMatchObject({ calculator: "discount", currency: "ALL", outputs: { discount_amount: 330, discounted_price: 1870 },
    inputs: { price: { value: 2200, source: "verified", editable: false, ref: { type: "product", id: PRODUCT } }, percent: { value: 15, source: "hypothetical", editable: true, max: 100 } },
    apply: { operation: "product.edit", field: "price_amount", output: "discounted_price", target: PRODUCT } });
  expect(out.facts[0]).toMatchObject({ class: "hypothesis", values: { hypothetical: expect.stringContaining("nothing was changed") } });
  expect(out.facts[1]).toMatchObject({ class: "verified", values: { price: 2200, currency: "ALL" } });
  expect(Object.values(out.datasets ?? {}).every(d => Dataset.safeParse(d).success)).toBe(true);
  // Each result stated alone says it is hypothetical; the calculation itself marks every input's origin.
  const all = Object.values(out.datasets ?? {}) as { shape: string; label: string; inputs?: { key: string; origin: string }[] }[];
  // Only the calculation: a separate card per result would keep the first values beside the owner's changed ones.
  expect(all.map(d => d.shape)).toEqual(["calculation"]);
  expect(all.find(d => d.shape === "calculation")?.inputs).toEqual([expect.objectContaining({ key: "price", origin: "verified" }), expect.objectContaining({ key: "percent", origin: "hypothetical" })]);
  expect(m.calls).toContainEqual(["products", "eq", "business_id", BUSINESS]);
});

it("a product of another business is not found; another currency than the product's is refused; a price on request has none", async () => {
  expect((await readCalculation(scope, { calculator: "discount", product_id: PRODUCT, percent: 10 } as never)).status).toBe("not_found");
  m.tables.products = { data: product, error: null };
  expect(await readCalculation(scope, { calculator: "discount", product_id: PRODUCT, percent: 10, currency: "EUR" } as never)).toMatchObject({ status: "invalid", reason: "currency_differs_from_product" });
  m.tables.products = { data: { ...product, price_mode: "request" }, error: null };
  expect(await readCalculation(scope, { calculator: "discount", product_id: PRODUCT, percent: 10 } as never)).toMatchObject({ status: "not_recorded" });
  expect(await readCalculation({ ...scope, modules: ["orders"] }, { calculator: "discount", product_id: PRODUCT, percent: 10 } as never)).toMatchObject({ status: "module_off" });
});

it("margin without a cost is incomplete, never assumed; gross is never called net", async () => {
  const out = await readCalculation(scope, { calculator: "margin", price: 2200, currency: "ALL" } as never);
  expect(out).toMatchObject({ status: "read", complete: false, reason: "missing_input:cost" });
  expect(out.calculation?.outputs).toEqual({ gross_profit: null, gross_margin_percent: null });
  expect(JSON.stringify(out)).not.toMatch(/net profit|fitim neto/i);
});

it("target reads this month's order value (orders placed, not revenue) and average itself; unknown stays hypothetical", async () => {
  m.runAnalytics.mockImplementation(async (_s: unknown, a: { metric: string }) => a.metric === "orders.value" ? reading([{ currency: "ALL", value: 60700 }]) : reading([{ currency: "ALL", value: 2300 }]));
  const out = await readCalculation(scope, { calculator: "target", target: 100000, currency: "ALL" } as never);
  expect(out.calculation?.inputs).toMatchObject({ achieved: { value: 60700, source: "verified", ref: { type: "analytics", metric: "orders.value" } }, average_order: { value: 2300, source: "verified" } });
  expect(out.calculation?.outputs).toEqual({ remaining: 39300, orders_needed: 18, units_needed: null });
  expect(JSON.stringify(out.facts)).toContain("not money collected or realized revenue");
  m.runAnalytics.mockResolvedValue({ status: "switched_off", reason: "assistant_analytics" });
  const unknown = await readCalculation(scope, { calculator: "target", target: 100000, currency: "ALL" } as never);
  expect(unknown.calculation?.inputs.achieved).toMatchObject({ value: null, source: "hypothetical", editable: true });
  expect(unknown).toMatchObject({ complete: false, reason: "missing_input:achieved" });
  expect(await readCalculation(scope, { calculator: "target", target: 100 } as never)).toMatchObject({ status: "invalid", reason: "currency_required" });
});

it("the reader's contract: a closed calculator list, only that calculator's inputs, typed numbers", () => {
  expect(readerArgs("calculation", { kind: "calculation", calculator: "quote", quantity: "20", unit_price: "2200", percent: "10", currency: "ALL" })).toMatchObject({ ok: true, args: { quantity: 20, unit_price: 2200 } });
  expect(readerArgs("calculation", { kind: "calculation", calculator: "formula", price: "1" })).toMatchObject({ ok: false, field: "calculator" });
  expect(readerArgs("calculation", { kind: "calculation", calculator: "discount", price: "1", percent: "2", cost: "3" })).toMatchObject({ ok: false, field: "cost" });
  // A target may take a product: its stored price becomes the unit price (never a number the model types for it).
  expect(readerArgs("calculation", { kind: "calculation", calculator: "target", product_id: PRODUCT, target: "1" })).toMatchObject({ ok: true });
  expect(readerArgs("calculation", { kind: "calculation", calculator: "discount", price: "abc", percent: "2" })).toMatchObject({ ok: false });
});

it("through the registry: the descriptor stays on the turn beside its dataset, never in the model's evidence", async () => {
  m.tables.products = { data: product, error: null };
  const access: Access = { userId: "u", businessId: BUSINESS, modules: ["products"], catalogSource: "internal", session: { slug: "zana", request: new Request("https://x.test") } };
  const turn = newReaderTurn();
  const result = await runReader(access, "calculation", { calculator: "discount", product_id: PRODUCT, percent: 15 }, turn);
  expect(result.status).toBe("read");
  const [id] = Object.keys(turn.calculations);
  expect(id in turn.datasets).toBe(true);
  expect(turn.calculations[id].apply?.target).toBe(PRODUCT);
  expect(JSON.stringify(result)).not.toContain("\"apply\"");
});

it("forms: only an allowed operation's own catalog fields, typed, the target as id; nothing else passes", () => {
  for (const [key, fields] of Object.entries(FORM_FIELDS)) for (const field of Object.keys(fields))
    expect(operationCatalog[key as keyof typeof operationCatalog].fields as readonly string[]).toContain(field);
  const form = operationForm("product.create", { name: "Puzzle", price_amount: 2200, secret: "x", id: "y" }, { currencies: ["ALL", "EUR"] });
  expect(form.fields.map(f => f.key)).toEqual(["name", "description", "sku", "price_amount", "currency", "is_active"]);
  expect(form.fields.find(f => f.key === "name")).toMatchObject({ label: "Emri", type: "text", required: true, value: "Puzzle" });
  expect(JSON.stringify(form)).not.toContain("secret");
  expect(formInput(form, { name: "Puzzle", price_amount: "2200.50", currency: "EUR", is_active: false })).toEqual({ ok: true, input: { name: "Puzzle", price_amount: 2200.5, currency: "EUR", is_active: false } });
  expect(formInput(form, { name: "Puzzle", owner_id: "x" })).toEqual({ ok: false, field: "owner_id" });
  expect(formInput(form, { currency: "USD" })).toEqual({ ok: false, field: "currency" });
  expect(formInput(form, { price_amount: "12abc" })).toEqual({ ok: false, field: "price_amount" });
  expect(formInput(form, { is_active: "yes" })).toEqual({ ok: false, field: "is_active" });
  const edit = operationForm("product.edit", { name: "Puzzle" }, { currencies: ["ALL"], target: PRODUCT });
  expect(formInput(edit, { price_amount: 1870 })).toEqual({ ok: true, input: { price_amount: 1870, id: PRODUCT } });
});

it("descriptors are signed for one business: another business, an edited value or interactions off fail", () => {
  const signed = signDescriptor("form", BUSINESS, operationForm("knowledge.save", { title: "Orari" }, { currencies: [] }))!;
  expect(verifyDescriptor("form", BUSINESS, signed)).toBe(true);
  expect(verifyDescriptor("form", OTHER, signed)).toBe(false);
  expect(verifyDescriptor("calculation", BUSINESS, signed)).toBe(false);
  expect(verifyDescriptor("form", BUSINESS, { ...signed, operation: "product.create" })).toBe(false);
  vi.stubEnv("ASSISTANT_INTERACTIONS", "off");
  expect(verifyDescriptor("form", BUSINESS, signed)).toBe(false);
  expect(signDescriptor("form", BUSINESS, { a: 1 })).toBeNull();
});
