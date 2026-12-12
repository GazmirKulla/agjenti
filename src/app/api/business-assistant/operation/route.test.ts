import { beforeEach, expect, it, vi } from "vitest";

/**
 * Phase 4b operation route: a signed form or calculation becomes the same confirmation ticket a planner proposal
 * becomes, through the real operationTicket and Ticket encryption; it never mutates, and the ticket is confirmed
 * through the existing executeTicket path (idempotent claim, uncertain on failure).
 */
const BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333", USER = "11111111-1111-4111-8111-111111111111";
const PRODUCT = "44444444-4444-4444-8444-444444444444";
const m = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null, member: true, sameOrigin: true, surfaces: true,
  modules: ["products", "knowledge"], policy: true, product: null as unknown, prepare: vi.fn(), execute: vi.fn(), events: [] as unknown[], writes: [] as string[],
}));
vi.mock("@/lib/auth/request", () => ({ getRequestUser: async () => m.user, permittedWrite: () => m.sameOrigin, bearerToken: () => undefined }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async (_u: string, slug: string) =>
  m.member && slug === "zana" ? { business: { id: "22222222-2222-4222-8222-222222222222", catalog_source: "internal" } } : null }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: async () => ({ enabledModules: m.modules }) }));
vi.mock("@/lib/business-assistant/report-surface", async original => ({ ...await original<typeof import("@/lib/business-assistant/report-surface")>(), surfacesOn: async () => m.surfaces }));
vi.mock("@/lib/actions/access", () => ({ requireActionAccess: async () => { if (!m.policy) throw new Error("denied"); } }));
vi.mock("@/lib/actions/operations/service", async original => ({ ...await original<typeof import("@/lib/actions/operations/service")>(), prepareOperation: m.prepare, executeOperation: m.execute }));
vi.mock("@/lib/business-assistant/calculation-reader", async original => ({ ...await original<typeof import("@/lib/business-assistant/calculation-reader")>(),
  productPrice: async (business: string, id: string) => business === "22222222-2222-4222-8222-222222222222" && id === "44444444-4444-4444-8444-444444444444" ? m.product : null }));
vi.mock("@/lib/business-assistant/readers", async original => ({ ...await original<typeof import("@/lib/business-assistant/readers")>(), trackQuietly: (e: unknown[]) => { m.events.push(...e); } }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => new Proxy({}, { get: (_t, k) => () => { m.writes.push(String(k)); throw new Error("no database in this test"); } }) }));

import { POST } from "./route";
import { signDescriptor } from "@/lib/business-assistant/interaction-descriptor";
import { operationForm } from "@/lib/business-assistant/operation-forms";
import { describeCalculation } from "@/lib/business-assistant/calculation-reader";
import { executeTicket, openTicket } from "@/lib/business-assistant/service";
import { outcomeOf } from "@/lib/actions/operations/outcome";

const post = (body: unknown, slug = "zana") => POST(new Request(`https://agjenti.app/api/business-assistant/operation?slug=${slug}`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const productForm = (business = BUSINESS) => signDescriptor("form", business, operationForm("product.create", { name: "Puzzle" }, { currencies: ["ALL", "EUR"] }))!;
const discount = (business = BUSINESS, price = 2200) => signDescriptor("calculation", business, describeCalculation("discount", "ALL",
  { price: { value: price, source: "verified", ref: { type: "product", id: PRODUCT } }, percent: { value: 15, source: "hypothetical" } },
  { operation: "product.edit", field: "price_amount", output: "discounted_price", target: PRODUCT }))!;
const access = { userId: USER, businessId: BUSINESS, modules: ["products"], catalogSource: "internal" };

beforeEach(() => {
  process.env.ASSISTANT_INTERACTIONS = "on"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key-0123456789abcdef";
  Object.assign(m, { user: { id: USER }, member: true, sameOrigin: true, surfaces: true, modules: ["products", "knowledge"], policy: true, events: [], writes: [],
    product: { id: PRODUCT, name: "Puzzle", currency: "ALL", price: 2200, archived: false, updatedAt: "2026-12-10T10:00:00Z" } });
  m.prepare.mockReset(); m.execute.mockReset();
  m.prepare.mockImplementation(async (_b: string, _u: string, key: string, input: Record<string, unknown>) => ({ version: 1, key, input, snapshot: { updated_at: "2026-12-10T10:00:00Z" },
    requestId: "55555555-5555-4555-8555-555555555555", preview: { title: "Veprimi", subject: "Puzzle", fields: [{ label: "Çmimi", before: "2200", after: String(input.price_amount ?? "—") }] } }));
});

it("a submitted form becomes a ticket through prepareOperation; nothing is executed or written", async () => {
  const res = await post({ form: productForm(), values: { name: "Puzzle me foto", price_amount: "2200", currency: "ALL" } });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ status: "prepared", preview: { title: "Veprimi" }, token: expect.any(String) });
  expect(m.prepare).toHaveBeenCalledWith(BUSINESS, USER, "product.create", { name: "Puzzle me foto", price_amount: 2200, currency: "ALL" }, undefined);
  expect(m.execute).not.toHaveBeenCalled();
  expect(m.writes).toEqual([]);
  // The token is the existing confirmation ticket: it opens only for this person and business, before it expires.
  const ticket = openTicket(body.token, access);
  expect(ticket).toMatchObject({ action: "operation", businessId: BUSINESS, userId: USER, values: { operation: { key: "product.create" } } });
  expect(() => openTicket(body.token, { ...access, userId: "99999999-9999-4999-8999-999999999999" })).toThrow();
  expect(() => openTicket(body.token, { ...access, businessId: OTHER })).toThrow();
});

it("confirming goes through the existing execution: once, a second confirm returns the stored result, a failure is not a success", async () => {
  const { token } = await (await post({ form: productForm(), values: { name: "Puzzle" } })).json();
  m.execute.mockResolvedValueOnce({ message: "Produkti u krijua.", path: "products" });
  expect(await executeTicket(access, token)).toEqual({ message: "Produkti u krijua.", path: "products" });
  expect(m.execute).toHaveBeenCalledWith(BUSINESS, USER, expect.objectContaining({ requestId: "55555555-5555-4555-8555-555555555555" }), undefined);
  // executeOperation is the idempotent claim: the same requestId is what a duplicate confirm presents.
  m.execute.mockRejectedValueOnce(new Error("Ky veprim është në proces ose rezultati është i pasigurt. Kontrollo gjendjen para një propozimi tjetër."));
  await expect(executeTicket(access, token)).rejects.toThrow("i pasigurt");
  expect(m.execute.mock.calls[1][2].requestId).toBe(m.execute.mock.calls[0][2].requestId);
});

it("a refusal while preparing an operation changed nothing: it is a known failure, never uncertain", async () => {
  const { operationTicket } = await import("@/lib/business-assistant/service");
  m.prepare.mockRejectedValueOnce(new Error("Ky katalog menaxhohet nga burimi i jashtëm."));
  const error = await operationTicket(access as never, "product.edit", { id: PRODUCT, price_amount: 900 }).catch(e => e);
  expect(outcomeOf(error)).toBe("failed");
  expect(m.execute).not.toHaveBeenCalled();
});

it("an expired ticket cannot be confirmed", async () => {
  vi.useFakeTimers({ now: Date.now() });
  const { token } = await (await post({ form: productForm(), values: { name: "Puzzle" } })).json();
  // Before expiry another person or business is refused as failed (nothing changed), after it as expired.
  const caught = (a: typeof access) => { try { openTicket(token, a); } catch (e) { return outcomeOf(e); } };
  expect(caught({ ...access, businessId: OTHER })).toBe("failed");
  vi.advanceTimersByTime(10 * 60_000 + 1);
  expect(() => openTicket(token, access)).toThrow("skaduar");
  expect(caught(access)).toBe("expired");
  await expect(executeTicket(access, token)).rejects.toThrow("skaduar");
  expect(m.execute).not.toHaveBeenCalled();
  vi.useRealTimers();
});

it("refuses before preparing: other origin, interactions off, no session, no membership, tampered or foreign descriptor, surfaces off", async () => {
  const valid = { form: productForm(), values: { name: "Puzzle" } };
  m.sameOrigin = false; expect((await post(valid)).status).toBe(403); m.sameOrigin = true;
  process.env.ASSISTANT_INTERACTIONS = "off"; expect((await post(valid)).status).toBe(404); process.env.ASSISTANT_INTERACTIONS = "on";
  m.user = null; expect((await post(valid)).status).toBe(401); m.user = { id: USER };
  m.member = false; expect((await post(valid)).status).toBe(403); m.member = true;
  expect((await post({ ...valid, form: { ...productForm(), operation: "product.delete" } })).status).toBe(403);
  expect((await post({ ...valid, form: { ...productForm(), fields: [...productForm().fields, { key: "owner_id", label: "x", type: "text", required: false }] } })).status).toBe(403);
  expect((await post({ form: productForm(OTHER), values: { name: "Puzzle" } })).status).toBe(403);
  m.surfaces = false; expect((await post(valid)).status).toBe(404); m.surfaces = true;
  expect(m.prepare).not.toHaveBeenCalled();
});

it("refuses a field the form does not have, an unsupported operation, a module off, and a staff member without the action policy", async () => {
  expect(await (await post({ form: productForm(), values: { name: "Puzzle", is_featured: true } })).json()).toMatchObject({ status: "invalid", field: "is_featured" });
  const removal = signDescriptor("form", BUSINESS, { kind: "form", operation: "product.remove", title: "x", fields: [] })!;
  expect((await post({ form: removal, values: {} })).status).toBe(400);
  m.modules = ["knowledge"]; expect((await post({ form: productForm(), values: { name: "Puzzle" } })).status).toBe(404); m.modules = ["products", "knowledge"];
  m.policy = false; expect((await post({ form: productForm(), values: { name: "Puzzle" } })).status).toBe(403); m.policy = true;
  expect(m.prepare).not.toHaveBeenCalled();
});

it("the writer's refusal and a stale record come back as such; nothing is prepared", async () => {
  m.prepare.mockRejectedValueOnce(new Error("Vendos emrin e produktit (të paktën 2 karaktere)."));
  expect(await (await post({ form: productForm(), values: { name: "P" } })).json()).toMatchObject({ status: "invalid", error: expect.stringContaining("emrin") });
  m.prepare.mockRejectedValueOnce(Object.assign(new Error("Produkti ndryshoi gjatë përgatitjes. Rishqyrtoje."), { code: "stale" }));
  const stale = await post({ form: productForm(), values: { name: "Puzzle" } });
  expect(stale.status).toBe(409);
});

it("a calculation apply: the server recomputes from the product's stored price; only editable inputs change; a changed price is stale", async () => {
  const res = await post({ calculation: discount(), inputs: { percent: 20 } });
  expect(res.status).toBe(200);
  expect(m.prepare).toHaveBeenCalledWith(BUSINESS, USER, "product.edit", { id: PRODUCT, price_amount: 1760, currency: "ALL" }, undefined);
  // The verified price is not an input the browser can change, and no result travels from the browser.
  expect(await (await post({ calculation: discount(), inputs: { price: 100 } })).json()).toMatchObject({ status: "invalid", field: "price" });
  expect(await (await post({ calculation: discount(), inputs: { discounted_price: 1 } })).json()).toMatchObject({ status: "invalid", field: "discounted_price" });
  expect((await post({ calculation: { ...discount(), outputs: { discount_amount: 0, discounted_price: 1 } }, inputs: {} })).status).toBe(403);
  expect(await (await post({ calculation: discount(), inputs: { percent: 150 } })).json()).toMatchObject({ status: "invalid", field: "percent" });
  // The product's price changed since the calculation was shown: the owner reviews it again.
  m.product = { ...(m.product as object), price: 2300 };
  const stale = await post({ calculation: discount(), inputs: { percent: 20 } });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ status: "stale", error: expect.stringContaining("2300 ALL") });
  m.product = { ...(m.product as object), price: 2200, archived: true };
  expect((await post({ calculation: discount(), inputs: { percent: 20 } })).status).toBe(400);
  // A product of another business reads as absent.
  m.product = null;
  expect((await post({ calculation: discount(), inputs: { percent: 20 } })).status).toBe(400);
  expect(m.prepare).toHaveBeenCalledTimes(1);
  expect(m.execute).not.toHaveBeenCalled();
});

it("a calculation without an apply is never an operation", async () => {
  const margin = signDescriptor("calculation", BUSINESS, describeCalculation("margin", "ALL", { price: { value: 2200, source: "hypothetical" }, cost: { value: 1400, source: "hypothetical" } }))!;
  expect((await post({ calculation: margin, inputs: { cost: 1500 } })).status).toBe(400);
  expect(m.prepare).not.toHaveBeenCalled();
});
