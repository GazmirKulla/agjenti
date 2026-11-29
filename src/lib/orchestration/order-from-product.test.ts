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
import { initialSnapshot, type Snapshot, type FactInput, type Observation } from "./contracts";
import { compileVisualProcesses } from "./visual-definition";
import { definitionFor, recordPresentation, transitionCustomer, type Environment } from "./transition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { orderContext } from "./order-context";
import { automaticGraph, automaticReadiness } from "./automatic-process";
import type { VisualVersion } from "@/lib/workflows/visual/types";

const business = "00000000-0000-4000-8000-0000000000b1";
const id = { standard: "00000000-0000-4000-8000-0000000000a1", variants: "00000000-0000-4000-8000-0000000000a2",
  migrated: "00000000-0000-4000-8000-0000000000a3", both: "00000000-0000-4000-8000-0000000000a4" };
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
  db.variants = [variant(id.variants, "S", 12), variant(id.variants, "M", 13), variant(id.both, "S", 15), variant(id.both, "M", 16)];
});

const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: true, localOrders: true, bookingCalendar: false, bookableServices: false } as Parameters<typeof automaticReadiness>[0]))!;
const version: VisualVersion = { id: "automatic", businessId: business, createdAt: "today", graph };
const customer = { customer_name: "Example Customer", customer_phone: "+355691234567", customer_city: "Tirane", customer_address: "Example address" };

async function start(productId: string, given: Record<string, string> = {}) {
  const definitions = compileVisualProcesses(version).filter(d => d.id === "auto_order");
  const ctx = orderContext([version]);
  const env: Environment = { mode: "test", now: 1, promptTtlMs: 60000, definitions, startableVersionIds: new Set([version.id]), tools: [orderToolPolicy()],
    resolveDefinition: (definition, instance) => ctx.withVariants(definition, instance), serverFacts: (definition, instance) => ctx.serverFacts(definition, instance) };
  const { key } = orderFields("auto_order");
  const event = { id: "start", businessId: business, conversationId: "conversation", actor: "customer" as const, message: "order" };
  const observation: Observation = { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "auto_order", versionId: version.id, evidence: "order",
    initialFacts: Object.entries({ [key("productId")]: productId, ...customer, ...given }).map(([fieldId, value]) => ({ fieldId, value, evidence: "order" })) }] };
  const snapshot = initialSnapshot(business, "conversation", "test");
  await ctx.prepare(snapshot, definitions, observation);
  const first = transitionCustomer(snapshot, event, observation, env);
  const instanceId = first.state.focusId!;
  const answer = (state: Snapshot, values: FactInput[]) => transitionCustomer(state, { ...event, id: `answer-${state.revision}`, message: values.map(v => v.evidence).join(" ") },
    { revision: state.revision, needsClarification: false, commands: [{ kind: "facts", instanceId, values }] }, env).state;
  const photo = (state: Snapshot) => {
    const asked = recordPresentation(state, [state.instances[instanceId].wait!.id], 1);
    return transitionCustomer(asked, { ...event, id: `photo-${asked.revision}`, message: "" }, { revision: asked.revision, needsClarification: false, commands: [] }, { ...env, photoReceived: true }).state;
  };
  const approve = (state: Snapshot) => {
    const instance = state.instances[instanceId];
    expect(definitionFor(state, instance, env).steps.find(s => s.id === instance.stepId)).toMatchObject({ kind: "confirm" });
    const shown = recordPresentation(state, [instance.wait!.id], 1);
    return transitionCustomer(shown, { ...event, id: "approve", message: "approve" }, { revision: shown.revision, needsClarification: false,
      commands: [{ kind: "approve", instanceId, waitId: instance.wait!.id, evidence: "approve" }] }, env);
  };
  const waiting = (state: Snapshot) => state.instances[instanceId].wait?.fieldId;
  const definition = (state: Snapshot) => definitionFor(state, state.instances[instanceId], env);
  return { state: first.state, answer, photo, approve, waiting, definition };
}

describe("an order taken from the product's own data", () => {
  it("a standard product goes straight to the review and the order carries no template", async () => {
    const h = await start(id.standard);
    expect(h.definition(h.state).fields.some(f => f.id.startsWith("variant_") || f.id.startsWith("ask_"))).toBe(false);
    const [action] = h.approve(h.state).actions;
    expect(action.input).toMatchObject({ productId: id.standard, unitAmount: 10, currency: "EUR", quantity: 1, options: "{}" });
    expect(action.input).not.toHaveProperty("productTypeId");
    expect(orderToolPolicy().inputs.map(i => i.key)).not.toContain("productTypeId");
  });
  it("a product with variants offers only its real active choices and prices the chosen one", async () => {
    const h = await start(id.variants);
    expect(h.waiting(h.state)).toBe("variant_madhesia");
    expect(h.definition(h.state).fields.find(f => f.id === "variant_madhesia")).toMatchObject({ type: "choice", options: ["S", "M"] });
    expect(() => h.answer(h.state, [{ fieldId: "variant_madhesia", value: "XL", evidence: "XL" }])).toThrow();
    const [action] = h.approve(h.answer(h.state, [{ fieldId: "variant_madhesia", value: "M", evidence: "M" }])).actions;
    expect(action.input).toMatchObject({ unitAmount: 13, options: JSON.stringify({ variant_madhesia: "M" }) });
  });
  it("a product with variants and personalization asks the choice, the text and the photo, and uses what the customer already gave", async () => {
    const h = await start(id.both, { variant_madhesia: "S", ask_tema_teksti: "Ana 30" });
    expect(h.definition(h.state).fields.map(f => f.id)).toEqual(expect.arrayContaining(["variant_madhesia", "ask_tema_teksti", "ask_foto_klienti"]));
    // The variant and the text came with the first message: only the photo is still asked.
    expect(h.waiting(h.state)).toBe("ask_foto_klienti");
    const [action] = h.approve(h.photo(h.state)).actions;
    expect(action.input).toMatchObject({ unitAmount: 15 });
    expect(JSON.parse(String(action.input.options))).toEqual({ variant_madhesia: "S", ask_tema_teksti: "Ana 30", ask_foto_klienti: true });
  });
  it("a migrated product asks the text and photo its old template kept, now from its own questions", async () => {
    const h = await start(id.migrated);
    // In the order of the business's questions: the photo ("Foto" existed before), then the text.
    expect(h.waiting(h.state)).toBe("ask_foto_klienti");
    const sent = h.photo(h.state);
    expect(h.waiting(sent)).toBe("ask_tema_teksti");
    const [action] = h.approve(h.answer(sent, [{ fieldId: "ask_tema_teksti", value: "Gëzuar", evidence: "Gëzuar" }])).actions;
    expect(JSON.parse(String(action.input.options))).toEqual({ ask_foto_klienti: true, ask_tema_teksti: "Gëzuar" });
  });
});
