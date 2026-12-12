import { beforeEach, expect, it, vi } from "vitest";

/**
 * When the owner asks to see a product, does the real planner read it (so the server can show its card and the facts are
 * that product's own) instead of answering from the catalog list, and never write a photo address in the message?
 * Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/business-assistant/product-show.live.test.ts
 * The database is synthetic and in memory, with products whose names are alike; nothing is read from or written to a real
 * business. The requests are test data in several languages; the runtime holds no phrase lists.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
type Row = Record<string, unknown>;
const { business, base, PRODUCTS, m } = vi.hoisted(() => {
const business = "22222222-2222-4222-8222-222222222222";
const base = "https://db.example.test";
const image = (name: string) => `${base}/storage/v1/object/public/product-images/${business}/${name}.png`;
const product = (id: string, name: string, price: number) => ({ id, business_id: business, name, price_amount: price, price_mode: "from", currency: "ALL",
  image_url: image(id.slice(0, 8)), is_active: true, archived_at: null, availability: "available", stock_mode: "off", stock_quantity: null, item_kind: "product",
  description: `${name}, e personalizuar.`, sku: null, attributes: {}, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-24T09:00:00Z" });
const PRODUCTS = [
  product("a1111111-1111-4111-8111-111111111111", "Puzzle me Personazhe", 2200),
  product("b2222222-2222-4222-8222-222222222222", "Bluza me Foto", 1200),
  product("c3333333-3333-4333-8333-333333333333", "Bluza me Personazhe", 1500),
  product("d4444444-4444-4444-8444-444444444444", "Foto në Puzzle", 1800),
];
  return { business, base, PRODUCTS, m: { reads: [] as { kind: string; args: unknown }[] } };
});
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/settings/store", () => ({ settingsContext: async () => ({ stock: { deduct: false } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const eqs: [string, unknown][] = [], likes: [string, string][] = [];
  // Filters as the database applies them: equality and a case-insensitive contains (the search's ilike).
  const rows = () => (table === "products" ? PRODUCTS : []).filter(row => eqs.every(([key, value]) => key === "business_id" || (row as Row)[key] === value)
    && likes.every(([key, text]) => String((row as Row)[key] ?? "").toLowerCase().includes(text.toLowerCase())));
  const q: Record<string, unknown> = { then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows(), count: rows().length, error: null }).then(ok),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }), single: async () => ({ data: rows()[0] ?? null, error: null }),
    eq: (key: string, value: unknown) => { eqs.push([key, value]); return q; },
    ilike: (key: string, pattern: string) => { likes.push([key, pattern.replace(/^%|%$/g, "").replace(/\\(.)/g, "$1")]); return q; } };
  for (const name of ["select", "is", "gte", "order", "limit", "in", "returns", "range", "not", "neq", "or", "lt", "lte", "gt"]) q[name] = () => q;
  return q;
}, rpc: async () => ({ data: null, error: null }) }) }));
vi.mock("./report-surface", async original => ({ ...await original<typeof import("./report-surface")>(), assistantDisplay: async () => ({ surfaces: true, analytics: false }) }));
vi.mock("./product-fields", async original => ({ ...await original<typeof import("./product-fields")>(), loadProductSetup: async () => ({ ...(await original<typeof import("./product-fields")>()).unknownProductSetup(), fieldsRead: true }) }));
vi.mock("./readers", async original => {
  const real = await original<typeof import("./readers")>();
  return { ...real, trackQuietly: () => undefined, runReader: async (...args: Parameters<typeof real.runReader>) => { m.reads.push({ kind: args[1], args: args[2] }); const out = await real.runReader(...args); if (process.env.PROBE_DEBUG) process.stderr.write(`READ ${JSON.stringify(out).slice(0, 600)}\n`); return out; } };
});
vi.mock("@/lib/actions/operations/access", async original => ({ ...await original<typeof import("@/lib/actions/operations/access")>(), operationActor: async () => ({ businessId: business, userId: "owner" }) }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));

const access = { businessId: business, userId: "owner", modules: ["knowledge", "products"], catalogSource: "internal" as const, session: { slug: "studio", request: new Request("https://example.test") } };
beforeEach(() => { m.reads = []; process.env.TOKEN_ENCRYPTION_KEY ||= "synthetic-test-key"; process.env.ASSISTANT_INTERACTIONS = "on"; process.env.NEXT_PUBLIC_SUPABASE_URL = base; });

async function ask(question: string) {
  const { planRequest } = await import("./service");
  const result = await planRequest(access as never, question, []);
  const surface = JSON.stringify((result.blocks ?? []).filter(b => (b as { type: string }).type === "surface"));
  const outcome = { question, reads: m.reads.map(r => ({ kind: r.kind, id: (r.args as Row | undefined)?.product_id ?? (r.args as Row | undefined)?.id ?? null })),
    blocks: (result.blocks ?? []).map(b => (b as { type: string }).type), surfaceProducts: PRODUCTS.filter(p => surface.includes(p.id)).map(p => p.name),
    address: /https?:\/\//.test(result.message), message: result.message.slice(0, 200) };
  process.stderr.write(`${JSON.stringify(outcome)}\n`);
  return outcome;
}
const puzzle = PRODUCTS[0];

it.skipIf(!live)("show one product with its photo: reads that product, card, no address in the text", async () => {
  const r = await ask("Më trego produktin Puzzle me Personazhe me foton e tij.");
  // Read: by its id (product_detail) or by a search that found it; either way the card is that product's alone.
  expect(r.reads.every(read => !read.id || read.id === puzzle.id)).toBe(true);
  expect(r.surfaceProducts).toEqual([puzzle.name]);
  expect(r.address).toBe(false);
}, 120_000);

it.skipIf(!live)("the price of one product, in English: its own price, read", async () => {
  const r = await ask("How much does Puzzle me Personazhe cost?");
  expect(r.message).toMatch(/2[ .,]?200/);
  expect(r.message).not.toMatch(/1[ .,]?200/);
}, 120_000);

it.skipIf(!live)("a product whose name is close to another's: the one asked, not its neighbour", async () => {
  const r = await ask("Ma shfaq Bluza me Foto.");
  expect(r.reads.every(read => !read.id || read.id === PRODUCTS[1].id)).toBe(true);
  expect(r.surfaceProducts).toEqual([PRODUCTS[1].name]);
  expect(r.address).toBe(false);
}, 120_000);

it.skipIf(!live)("the products with their photos: read, shown, no addresses in the text", async () => {
  const r = await ask("Më trego produktet që kemi me foto.");
  expect(r.surfaceProducts.length).toBe(PRODUCTS.length);
  expect(r.address).toBe(false);
}, 120_000);
