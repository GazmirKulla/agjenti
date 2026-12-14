import { beforeEach, describe, expect, it, vi } from "vitest";
// A product read from a reference (a photo, a caption, an ad) is a candidate, not the customer's choice and not a
// request to order (live validation 9 Dec: an order started from an image reading). The real automatic order process
// over catalog rows as the database returns them; the observations stand for what a reading may propose.
const db = vi.hoisted(() => ({ products: [] as Record<string, unknown>[] }));
vi.mock("@/lib/capabilities/enforcement", () => ({ requireRuntimeModules: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const eq: Record<string, unknown> = {};
  const rows = () => (table === "products" ? db.products : []).filter(row => Object.entries(eq).every(([key, value]) => row[key] === value));
  const q = { select: () => q, eq: (key: string, value: unknown) => { eq[key] = value; return q; }, order: () => q,
    maybeSingle: async () => ({ data: table === "businesses" ? { product_fields: [] } : rows()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }) };
  return q;
} }) }));
import { initialSnapshot, type Observation, type Snapshot } from "./contracts";
import { compileVisualProcesses } from "./visual-definition";
import { transitionCustomer, type Environment } from "./transition";
import { orderFields, orderToolPolicy } from "./order-definition";
import { orderContext } from "./order-context";
import { automaticGraph, automaticReadiness } from "./automatic-process";
import type { VisualVersion } from "@/lib/workflows/visual/types";
import { formatReferences, referencesFromFixtures } from "@/lib/conversations/message-references";

const business = "00000000-0000-4000-8000-0000000000c1";
const puzzle = "00000000-0000-4000-8000-0000000000c2", frame = "00000000-0000-4000-8000-0000000000c3";
const names: Record<string, string> = { [puzzle]: "Puzzle me foto 108 pjesë", [frame]: "Kornizë me foto 20x30" };
const row = (id: string, price: number) => ({ id, business_id: business, name: names[id], price_amount: price, price_mode: "fixed", price_unit: null, currency: "ALL",
  attributes: {}, source: "manual", external_spec: null, agent_orders: true, is_active: true });
beforeEach(() => { db.products = [row(puzzle, 2500), row(frame, 1800)]; });

const graph = automaticGraph(automaticReadiness({ modules: null, orderableProducts: true, localOrders: true, bookingCalendar: false, bookableServices: false } as Parameters<typeof automaticReadiness>[0]))!;
const version: VisualVersion = { id: "automatic", businessId: business, createdAt: "today", graph };
const definitions = compileVisualProcesses(version).filter(d => d.id === "auto_order");
const ctx = orderContext([version]);
const productKey = orderFields("auto_order").key("productId");
/** referenceTurn as conversation.ts sets it: this turn points at something; byId are the products the server matched by id. */
const environment = (reference?: { byId?: string[] }): Environment => ({ mode: "test", now: 1, promptTtlMs: 60000, definitions, startableVersionIds: new Set([version.id]),
  tools: [orderToolPolicy()], resolveDefinition: (d, i) => ctx.withVariants(d, i), serverFacts: (d, i) => ctx.serverFacts(d, i),
  ...(reference ? { referenceTurn: { byId: new Set(reference.byId ?? []), productName: (id: string) => names[id] ?? null } } : {}) });
let turn = 0;
async function read(state: Snapshot, message: string, observation: Omit<Observation, "revision">, env: Environment) {
  const full = { revision: state.revision, ...observation };
  await ctx.prepare(state, definitions, full);
  return transitionCustomer(state, { id: `job:${++turn}:customer`, businessId: business, conversationId: "conversation", actor: "customer", message }, full, env);
}
const startOrder = (productId: string, evidence: string): Omit<Observation, "revision"> => ({ needsClarification: false,
  commands: [{ kind: "start", definitionId: "auto_order", versionId: version.id, evidence, initialFacts: [{ fieldId: productKey, value: productId, evidence }] }] });
const orders = (state: Snapshot) => Object.values(state.instances).filter(i => !i.checkout);
const empty = () => initialSnapshot(business, "conversation", "test");

describe("a product taken from a reference is a candidate until the customer confirms it", () => {
  it("image-based identification without confirmation: no order starts; the reply asks about that product", async () => {
    // The customer's photo was read; the reading proposes the puzzle and an order for it.
    const held = await read(empty(), "A mund ta beni këtë?", startOrder(puzzle, "A mund ta beni këtë?"), environment({}));
    expect(orders(held.state)).toEqual([]);
    expect(held.notices).toEqual([{ kind: "clarify", reason: "candidate_product", productId: puzzle }]);
    expect(held.state.offers).toEqual({});
    // Their answer is read as usual next turn: the confirmation turn points at nothing new, so it is theirs.
    const confirmed = await read(held.state, "Po, atë dua ta porosis", startOrder(puzzle, "Po, atë dua ta porosis"), environment(undefined));
    expect(orders(confirmed.state).map(i => i.facts[productKey]?.value)).toEqual([puzzle]);
  });

  it("product confirmation without purchase intent leaves nothing pending that a later yes could turn into an order", async () => {
    const held = await read(empty(), "Sa kushton kjo?", startOrder(puzzle, "Sa kushton kjo?"), environment({}));
    // "Yes, that one" to the confirmation question: the reading proposes no process (only a product question).
    const confirmed = await read(held.state, "Po, ai është", { needsClarification: false, commands: [] }, environment(undefined));
    expect(orders(confirmed.state)).toEqual([]);
    expect(confirmed.state.offers).toEqual({});
    expect(confirmed.notices).toEqual([]);
  });

  it("explicit purchase intent with an ambiguous product: the intent does not make the candidate the choice", async () => {
    // An ad without an id match; the customer clearly wants to order "this".
    const held = await read(empty(), "Dua ta porosis këtë", startOrder(frame, "Dua ta porosis këtë"), environment({}));
    expect(orders(held.state)).toEqual([]);
    expect(held.notices).toEqual([{ kind: "clarify", reason: "candidate_product", productId: frame }]);
    // A reading that itself finds the reference ambiguous cannot act at all (existing rule; run-turn turns it into a clarify).
    await expect(read(empty(), "Dua ta porosis këtë", { ...startOrder(frame, "Dua ta porosis këtë"), needsClarification: true }, environment({})))
      .rejects.toMatchObject({ code: "ambiguous_commands" });
  });

  it("explicitly named product with purchase intent starts at once, with no extra confirmation question", async () => {
    // Named as the catalogue names it, even without ë.
    const message = "Dua te porosis Puzzle me foto 108 pjese";
    const started = await read(empty(), message, startOrder(puzzle, message), environment({}));
    expect(orders(started.state).map(i => i.facts[productKey]?.value)).toEqual([puzzle]);
    expect(started.notices.some(n => n.reason === "candidate_product")).toBe(false);
    // A turn that points at nothing is not affected.
    const plain = await read(empty(), "Dua puzzle-in", startOrder(puzzle, "Dua puzzle-in"), environment(undefined));
    expect(orders(plain.state)).toHaveLength(1);
  });

  it("existing deterministic product matches start directly; a candidate never replaces an order's product", async () => {
    // The story the customer replied to was matched to the puzzle by its id.
    const byId = await read(empty(), "Dua ta porosis këtë", startOrder(puzzle, "Dua ta porosis këtë"), environment({ byId: [puzzle] }));
    const [order] = orders(byId.state);
    expect(order.facts[productKey]?.value).toBe(puzzle);
    expect(byId.notices.some(n => n.reason === "candidate_product")).toBe(false);
    // Later a photo is read and the reading proposes switching the order to the frame.
    const switched = await read(byId.state, "Po kjo?", { needsClarification: false, commands: [{ kind: "facts", instanceId: order.id,
      values: [{ fieldId: productKey, value: frame, evidence: "kjo" }] }] }, environment({}));
    expect(switched.state.instances[order.id].facts[productKey]?.value).toBe(puzzle);
    expect(switched.notices).toContainEqual({ kind: "clarify", instanceId: order.id, reason: "candidate_product", productId: frame });
  });
});

describe("which turns carry candidates (shared references)", () => {
  const turnOf = (fixtures: Parameters<typeof referencesFromFixtures>[0]) => formatReferences(referencesFromFixtures(fixtures))!.candidateInThisTurn;
  it("a reference without an id match in this turn does; matched, earlier and unread customer photos do not", () => {
    expect(turnOf([{ kind: "ad", text: "Puzzle me foto" }])).toBe(true);
    expect(turnOf([{ kind: "story", available: false, unavailableReason: "not_readable" }])).toBe(true);
    expect(turnOf([{ kind: "story", text: "Puzzle", productId: puzzle }])).toBe(false);
    expect(turnOf([{ kind: "ad", text: "Puzzle me foto", inThisTurn: false }])).toBe(false);
    // A customer's own photo names a product only once it was read.
    expect(turnOf([{ kind: "customer_photo" }])).toBe(false);
    expect(turnOf([{ kind: "customer_photo", image: "cake" }])).toBe(true);
  });
});
