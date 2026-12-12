import { beforeEach, describe, expect, it, vi } from "vitest";
// What the agent asks comes from the product's own data, with no global order template:
// the real automatic process and the real order context, over catalog rows as the database returns them.
const db = vi.hoisted(() => ({ products: [] as Record<string, unknown>[], variants: [] as Record<string, unknown>[], fields: [] as unknown[] }));
vi.mock("@/lib/capabilities/enforcement", () => ({ requireRuntimeModules: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const eq: Record<string, unknown> = {};
  const rows = () => (table === "products" ? db.products : table === "product_variants" ? db.variants : [])
    .filter(row => Object.entries(eq).every(([key, value]) => row[key] === value));
  const q = { select: () => q, eq: (key: string, value: unknown) => { eq[key] = value; return q; }, order: () => q,
    maybeSingle: async () => ({ data: table === "businesses" ? { product_fields: db.fields } : rows()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }) };
  return q;
} }) }));
import { checkoutOf, itemOf, linesOf } from "./basket-test-support";
import { initialSnapshot, type Snapshot, type FactInput, type Observation } from "./contracts";
import { compileVisualProcesses } from "./visual-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { orderContext } from "./order-context";
import { automaticGraph, automaticReadiness } from "./automatic-process";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { buildOrderPreview } from "@/lib/orders/order-preview";
import { readBusinessFields } from "@/lib/items/fields";
import { choiceLists } from "@/lib/products/variants";
import type { LinkedSpec } from "@/lib/integrations/linked-catalog";

const business = "00000000-0000-4000-8000-0000000000b1";
const id = { standard: "00000000-0000-4000-8000-0000000000a1", variants: "00000000-0000-4000-8000-0000000000a2",
  migrated: "00000000-0000-4000-8000-0000000000a3", both: "00000000-0000-4000-8000-0000000000a4", puzzle: "00000000-0000-4000-8000-0000000000a6" };
const row = (productId: string, name: string, price: number, attributes: Record<string, unknown> = {}) => ({ id: productId, business_id: business, name,
  price_amount: price, price_mode: "fixed", price_unit: null, currency: "EUR", attributes, source: "manual", external_spec: null, agent_orders: true, is_active: true });
const variant = (productId: string, size: string, price: number) => ({ id: `${productId}-${size}`, business_id: business, product_id: productId, options: { madhesia: size }, sku: null, price_amount: price, is_active: true });

beforeEach(() => {
  // The shape the migration leaves: the template's text step became "Tema / teksti", its photo step reused the business's "Foto".
  db.fields = [{ key: "foto_klienti", label: "Foto", type: "photo", ask: true }, { key: "madhesia", label: "Madhësia", type: "select", variant: true },
    { key: "tema_teksti", label: "Tema / teksti", type: "text", ask: true }];
  db.products = [row(id.standard, "Standard", 10), row(id.variants, "Bluzë me variante", 12),
    row(id.migrated, "Puzzle personal", 20, { tema_teksti: true, foto_klienti: true }),
    row(id.both, "Bluzë me variante dhe tekst", 15, { tema_teksti: true, foto_klienti: true })];
  // A product linked to the business website: the format is the variant, a photo is required, gift wrap is a paid extra for A3 only.
  db.products.push({ ...row(id.puzzle, "Puzzle me foto", 0), price_mode: "from", source: "linked", external_spec: { version: 2, options: [{ key: "format", label: "Formati", required: true, affectsPrice: true, values: [{ id: "f4", name: "A4" }, { id: "f3", name: "A3" }] }],
    addons: [{ id: "gift", name: "Kuti dhuratë", price: 300, appliesToVariants: ["ext-a3"] }, { id: "frame", name: "Kornizë", price: 900 }],
    fields: [{ key: "photo", label: "Fotoja", type: "photo", appliesTo: "item", required: true, max: 2 }] } });
  db.variants = [variant(id.variants, "S", 12), variant(id.variants, "M", 13), variant(id.both, "S", 15), variant(id.both, "M", 16),
    { ...variant(id.puzzle, "A4", 2000), options: { format: "A4" }, external_id: "ext-a4" }, { ...variant(id.puzzle, "A3", 2700), options: { format: "A3" }, external_id: "ext-a3" }];
});

const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: true, localOrders: true, bookingCalendar: false, bookableServices: false } as Parameters<typeof automaticReadiness>[0]))!;
const version: VisualVersion = { id: "automatic", businessId: business, createdAt: "today", graph };
const customerAnswers: Record<string, string> = { customer_name: "Example Customer", customer_phone: "+355691234567", customer_city: "Tirane", customer_address: "Example address" };
const customer = { customer_name: "Example Customer", customer_phone: "+355691234567", customer_city: "Tirane", customer_address: "Example address" };

async function start(productId: string, given: Record<string, string | boolean> = {}, withCustomer = true) {
  const definitions = compileVisualProcesses(version).filter(d => d.id === "auto_order");
  const ctx = orderContext([version]);
  const env: Environment = { mode: "test", now: 1, promptTtlMs: 60000, definitions, startableVersionIds: new Set([version.id]), tools: [orderToolPolicy()],
    resolveDefinition: (definition, instance) => ctx.withVariants(definition, instance), serverFacts: (definition, instance) => ctx.serverFacts(definition, instance) };
  const { key } = orderFields("auto_order");
  const event = { id: "start", businessId: business, conversationId: "conversation", actor: "customer" as const, message: "order" };
  const observation: Observation = { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "auto_order", versionId: version.id, evidence: "order",
    initialFacts: Object.entries({ [key("productId")]: productId, ...(withCustomer ? customer : {}), ...given }).map(([fieldId, value]) => ({ fieldId, value, evidence: "order" })) }] };
  const snapshot = initialSnapshot(business, "conversation", "test");
  await ctx.prepare(snapshot, definitions, observation);
  const first = transitionCustomer(snapshot, event, observation, env);
  // The item asks its own questions; then the basket's checkout asks the customer's details and holds the review.
  const instanceId = itemOf(first.state).id;
  const answer = (state: Snapshot, values: FactInput[]) => transitionCustomer(state, { ...event, id: `answer-${state.revision}`, message: values.map(v => v.evidence).join(" ") },
    { revision: state.revision, needsClarification: false, commands: [{ kind: "facts", instanceId: state.focusId!, values }] }, env).state;
  const photo = (state: Snapshot) => {
    const asked = recordPresentation(state, [state.instances[state.focusId!].wait!.id], 1);
    return transitionCustomer(asked, { ...event, id: `photo-${asked.revision}`, message: "" }, { revision: asked.revision, needsClarification: false, commands: [] },
      { ...env, photoReceived: true, photoIds: ["11111111-1111-4111-8111-111111111111:0"] }).state;
  };
  const approve = (state: Snapshot) => {
    const instance = checkoutOf(state)!;
    expect(definitionFor(state, instance, env).steps.find(s => s.id === instance.stepId)).toMatchObject({ kind: "confirm" });
    const shown = recordPresentation(state, [instance.wait!.id], 1);
    return transitionCustomer(shown, { ...event, id: "approve", message: "approve" }, { revision: shown.revision, needsClarification: false,
      commands: [{ kind: "approve", instanceId: instance.id, waitId: instance.wait!.id, evidence: "approve" }] }, env);
  };
  const waiting = (state: Snapshot) => state.focusId ? state.instances[state.focusId].wait?.fieldId : undefined;
  const definition = (state: Snapshot) => definitionFor(state, state.instances[instanceId], env);
  return { state: first.state, answer, photo, approve, waiting, definition, instanceId };
}

describe("an order taken from the product's own data", () => {
  it("a standard product goes straight to the review and the order carries no template", async () => {
    const h = await start(id.standard);
    expect(h.definition(h.state).fields.some(f => f.id.startsWith("variant_") || f.id.startsWith("ask_"))).toBe(false);
    const [action] = h.approve(h.state).actions;
    expect(linesOf(action)[0]).toMatchObject({ productId: id.standard, unitAmount: 10, currency: "EUR", quantity: 1, options: "{}" });
    expect(linesOf(action)[0]).not.toHaveProperty("productTypeId");
    expect(orderToolPolicy().inputs.map(i => i.key)).not.toContain("productTypeId");
  });
  it("a product with variants offers only its real active choices and prices the chosen one", async () => {
    const h = await start(id.variants);
    expect(h.waiting(h.state)).toBe("variant_madhesia");
    expect(h.definition(h.state).fields.find(f => f.id === "variant_madhesia")).toMatchObject({ type: "choice", options: ["S", "M"] });
    // A size it does not have is left out and asked again; the order keeps waiting for the size.
    const leftOut = h.answer(h.state, [{ fieldId: "variant_madhesia", value: "XL", evidence: "XL" }]);
    expect(leftOut.instances[leftOut.focusId!].facts.variant_madhesia).toBeUndefined();
    expect(h.waiting(leftOut)).toBe("variant_madhesia");
    const [action] = h.approve(h.answer(h.state, [{ fieldId: "variant_madhesia", value: "M", evidence: "M" }])).actions;
    expect(linesOf(action)[0]).toMatchObject({ unitAmount: 13, options: JSON.stringify({ variant_madhesia: "M" }) });
  });
  it("a product with variants and personalization asks the choice, the text and the photo, and uses what the customer already gave", async () => {
    const h = await start(id.both, { variant_madhesia: "S", ask_tema_teksti: "Ana 30" });
    expect(h.definition(h.state).fields.map(f => f.id)).toEqual(expect.arrayContaining(["variant_madhesia", "ask_tema_teksti", "ask_foto_klienti"]));
    // The variant and the text came with the first message: only the photo is still asked.
    expect(h.waiting(h.state)).toBe("ask_foto_klienti");
    const [action] = h.approve(h.photo(h.state)).actions;
    expect(linesOf(action)[0]).toMatchObject({ unitAmount: 15 });
    expect(JSON.parse(String(linesOf(action)[0].options))).toEqual({ variant_madhesia: "S", ask_tema_teksti: "Ana 30", ask_foto_klienti: true });
  });
  it("a migrated product asks the text and photo its old template kept, now from its own questions", async () => {
    const h = await start(id.migrated);
    // In the order of the business's questions: the photo ("Foto" existed before), then the text.
    expect(h.waiting(h.state)).toBe("ask_foto_klienti");
    const sent = h.photo(h.state);
    expect(h.waiting(sent)).toBe("ask_tema_teksti");
    const [action] = h.approve(h.answer(sent, [{ fieldId: "ask_tema_teksti", value: "Gëzuar", evidence: "Gëzuar" }])).actions;
    expect(JSON.parse(String(linesOf(action)[0].options))).toEqual({ ask_foto_klienti: true, ask_tema_teksti: "Gëzuar" });
  });
  it("a website product: the format, the customer's photo and a paid extra only when chosen, priced like the database", async () => {
    const h = await start(id.puzzle, { variant_format: "A3", addon_gift: true });
    const fields = h.definition(h.state).fields;
    // Extras are optional answers, never asked as a step; gift wrap is offered for A3.
    expect(fields.filter(f => f.id.startsWith("addon_")).map(f => [f.id, f.required])).toEqual([["addon_gift", false], ["addon_frame", false]]);
    expect(h.waiting(h.state)).toBe("photo");
    const sent = h.photo(h.state);
    // The photo answer keeps the conversation photo the customer sent, for the order line.
    expect(sent.instances[h.instanceId].facts.photo).toMatchObject({ value: true, media: ["11111111-1111-4111-8111-111111111111:0"] });
    const [action] = h.approve(sent).actions;
    expect(linesOf(action)[0]).toMatchObject({ unitAmount: 3000 });
    expect(JSON.parse(String(linesOf(action)[0].options))).toEqual({ variant_format: "A3", photo: true, addon_gift: true });
  });
  it("a paid extra not offered for the chosen format is not offered", async () => {
    const h = await start(id.puzzle, { variant_format: "A4" });
    expect(h.definition(h.state).fields.filter(f => f.id.startsWith("addon_")).map(f => f.id)).toEqual(["addon_frame"]);
    const [action] = h.approve(h.photo(h.state)).actions;
    expect(linesOf(action)[0]).toMatchObject({ unitAmount: 2000 });
  });
  it.each(Object.entries(id))("the owner's preview asks what the agent asks, in the same order: %s", async (_name, productId) => {
    const product = db.products.find(p => p.id === productId)!;
    const preview = buildOrderPreview({ variants: db.variants.filter(v => v.product_id === productId) as never, lists: choiceLists(product.attributes),
      attributes: product.attributes, priceUnit: null, spec: (product.external_spec ?? null) as LinkedSpec | null, fields: readBusinessFields(db.fields) });
    // The real conversation: answer each question the agent waits for, until the order summary.
    const h = await start(productId, {}, false);
    let state = h.state; const waited: string[] = [];
    for (let i = 0; i < 20 && h.waiting(state); i++) {
      const fieldId = h.waiting(state)!, field = h.definition(state).fields.find(f => f.id === fieldId)!;
      waited.push(fieldId);
      state = field.type === "photo" ? h.photo(state)
        : h.answer(state, [{ fieldId, value: customerAnswers[fieldId] ?? field.options?.[0] ?? "Ana", evidence: customerAnswers[fieldId] ?? field.options?.[0] ?? "Ana" }]);
    }
    expect(preview.asked.map(a => a.id)).toEqual(waited);
    expect(preview.asked.filter(a => a.kind !== "customer").every(a => a.fromWebsite === Boolean(product.external_spec))).toBe(true);
  });
  it("the preview shows a paid extra as optional, never asked, and changes its signature when the product changes", async () => {
    const product = db.products.find(p => p.id === id.puzzle)!;
    const data = { variants: db.variants.filter(v => v.product_id === id.puzzle) as never, lists: {}, attributes: {}, priceUnit: null,
      spec: product.external_spec as LinkedSpec, fields: [] };
    const preview = buildOrderPreview(data);
    expect(preview.optional.map(o => [o.id, o.kind])).toEqual([["addon_gift", "extra"], ["addon_frame", "extra"]]);
    expect(preview.asked.map(a => a.kind)).toEqual(["variant", "photo", "customer", "customer", "customer", "customer"]);
    expect(buildOrderPreview(data).signature).toBe(preview.signature);
    expect(buildOrderPreview({ ...data, spec: { ...data.spec!, addons: [] } }).signature).not.toBe(preview.signature);
    // A business that made the city and address optional: the agent still asks them and lets the customer skip them.
    expect(buildOrderPreview(data, ["address", "city"]).asked.filter(a => a.kind === "customer").map(a => [a.id, a.required]))
      .toEqual([["customer_name", true], ["customer_phone", true], ["customer_city", false], ["customer_address", false]]);
  });
  it("a product priced per unit: the preview asks the quantity in that unit, labelled with the unit only", async () => {
    const preview = buildOrderPreview({ variants: [], lists: {}, attributes: {}, priceUnit: "m³", spec: null, fields: [] });
    expect(preview.asked.find(a => a.kind === "quantity")).toMatchObject({ label: "m³", required: true });
    expect(preview.automatic).not.toContain("quantity");
  });
});
