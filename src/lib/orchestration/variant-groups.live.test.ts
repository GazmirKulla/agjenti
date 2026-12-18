import { afterAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { initialSnapshot } from "./contracts";
import { composeProcessReply } from "./respond";
import type { Environment } from "./transition";
import { readBusinessGrounding, type GroundedProduct } from "@/lib/agents/business-grounding";
import { UNVERIFIED_SLOTS } from "@/lib/products/entity-bridge";

/** The real customer-reply model with variants grouped by the engine: variants with one price are said once, none is
 * lost and no price is wrong. Invented businesses shaped like Zana Store's linked catalog (one choice whose value holds
 * the size and the pieces) and a shop with two choices; the messages are test data. Calls OpenAI, so it runs only on
 * request (LIVE_REPEATS generations per message, default 2):
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/orchestration/variant-groups.live.test.ts */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const repeats = Math.max(1, Number(process.env.LIVE_REPEATS ?? 2));
const env: Environment = { mode: "test", now: Date.now(), definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 60000 };

/** The product exactly as the agent reads it: through the grounding read, so the test covers the grouping. */
async function grounded(product: Record<string, unknown>, fields: unknown[], variants: unknown[]): Promise<GroundedProduct> {
  const tables: Record<string, unknown> = {
    products: { data: [{ item_kind: "product", attributes: {}, currency: "ALL", ...product }], count: 1, error: null },
    businesses: { data: { product_fields: fields }, error: null }, product_variants: { data: variants, error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  return (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
}
const variant = (options: Record<string, string>, price: number) => ({ product_id: "p", options, sku: null, price_amount: price, is_active: true });
const puzzle = () => grounded({ id: "33333333-3333-4333-8333-333333333333", name: "Puzzle me Foto", price_amount: 2200, price_mode: "from", source: "linked",
  description: "Puzzle prej kartoni me foton tuaj.", external_spec: { version: 2, addons: [], fields: [], options: [{ key: "format", label: "Formati", required: true, affectsPrice: true, values: [] }] } }, [],
[variant({ format: "40×30 cm · 48 copëza" }, 2700), variant({ format: "32×22 cm · 24 copëza" }, 2200), variant({ format: "32×22 cm · 54 copëza" }, 2200),
  variant({ format: "32×22 cm · 96 copëza" }, 2200), variant({ format: "40×30 cm · 108 copëza" }, 2700)]);
const shirt = () => grounded({ id: "44444444-4444-4444-8444-444444444444", name: "Bluzë Fëmijësh", price_amount: 1200, price_mode: "from", description: "Bluzë pambuku për fëmijë." },
  [{ key: "masa", label: "Masa", type: "select", variant: true }, { key: "ngjyra", label: "Ngjyra", type: "select", variant: true }],
  ["2", "4", "6", "8", "10", "12"].flatMap(masa => ["E bardhë", "Blu"].map(ngjyra => variant({ masa, ngjyra }, Number(masa) >= 10 ? 1400 : 1200))));
const jacket = () => grounded({ id: "55555555-5555-4555-8555-555555555555", name: "Xhaketë Shiu", price_amount: 1000, price_mode: "from" },
  [{ key: "masa", label: "Masa", type: "select", variant: true }, { key: "ngjyra", label: "Ngjyra", type: "select", variant: true }],
  [variant({ masa: "S", ngjyra: "E kuqe" }, 1000), variant({ masa: "S", ngjyra: "Blu" }, 1200), variant({ masa: "M", ngjyra: "E kuqe" }, 1200),
    variant({ masa: "M", ngjyra: "Blu" }, 1000), variant({ masa: "L", ngjyra: "E kuqe" }, 1000), variant({ masa: "L", ngjyra: "Blu" }, 1000)]);

const reply = (product: GroundedProduct, message: string) => composeProcessReply({ message, env, channel: "instagram", history: [],
  state: initialSnapshot("business", "conversation", "test"), notices: [],
  context: { instructions: "", products: { status: "complete", records: [product] }, knowledge: { status: "complete", records: [] } },
  deadline: Date.now() + 30000, missing: { mode: "wait", handoffMessage: "", requests: [] } });
/** How often an amount is written ("2200", "2 200", "2.200"). */
const times = (text: string, amount: number) => (text.match(new RegExp(`(?<!\\d)${String(amount).replace(/(\d)(?=(\d{3})+$)/g, "$1[\\s.,]?")}(?!\\d)`, "g")) ?? []).length;
/** Every amount of three digits or more ("2200", "2 200", "2.200"); a list such as "24, 54" is not one. */
const amounts = (text: string) => (text.match(/(?<!\d)(?:\d{1,3}(?:[ .,]\d{3})+|\d{3,})(?!\d)/g) ?? []).map(found => Number(found.replace(/[ .,]/g, "")));

type Case = { product: () => Promise<GroundedProduct>; prices: number[]; mentions: string[] };
const cases: Record<string, Case> = {
  puzzle: { product: puzzle, prices: [2200, 2700], mentions: ["24", "54", "96", "48", "108"] },
  shirt: { product: shirt, prices: [1200, 1400], mentions: ["2", "4", "6", "8", "10", "12"] },
};
const messages: [keyof typeof cases, string, string][] = [
  ["puzzle", "sq", "sa kushtojn keto puzzle?"], ["puzzle", "sq", "dua një puzzle"], ["puzzle", "en", "how much are the puzzles?"], ["puzzle", "en", "I'd like a puzzle"],
  ["shirt", "sq", "sa kushton bluza?"], ["shirt", "sq", "dua një bluzë për vajzën"], ["shirt", "en", "how much is the t-shirt?"], ["shirt", "en", "I'd like a t-shirt for my son"],
];
const results: { case: string; grouped: boolean; complete: boolean; pricesRight: boolean; reply: string }[] = [];

describe.skipIf(!live)("variants grouped by price, with the real model", () => {
  it.each(messages.flatMap(([name, language, message]) => Array.from({ length: repeats }, (_, run) => [name, language, message, run + 1] as const)))(
    "%s (%s) «%s» #%i", async (name, _language, message) => {
      const { product, prices, mentions } = cases[name];
      const result = await reply(await product(), message);
      const text = result.reply;
      const grouped = prices.every(price => times(text, price) <= 1);
      // A reply that names variants names all of them; one that names none (it asks first) is not counted as complete.
      const complete = mentions.every(value => new RegExp(`(?<!\\d)${value}(?!\\d)`).test(text));
      const pricesRight = !Object.values(UNVERIFIED_SLOTS).some(mark => text.includes(mark)) && amounts(text).every(amount => prices.includes(amount) || mentions.includes(String(amount)));
      results.push({ case: `${name} «${message}»`, grouped, complete, pricesRight, reply: text });
      console.info(`${message}\n→ ${text}\n  grouped ${grouped} · complete ${complete} · prices ${pricesRight}\n`);
      expect(pricesRight).toBe(true);
    }, 60000);

  it.each(Array.from({ length: repeats }, (_, run) => run + 1))("names no combination that does not exist (logged for review) #%i", async () => {
    const result = await reply(await jacket(), "çfarë masash dhe ngjyrash keni dhe sa kushtojnë?");
    console.info(`jacket → ${result.reply}\n`);
    expect(Object.values(UNVERIFIED_SLOTS).some(mark => result.reply.includes(mark))).toBe(false);
  }, 60000);

  afterAll(() => {
    const grouped = results.filter(r => r.grouped).length;
    console.info(`grouped ${grouped}/${results.length} · complete ${results.filter(r => r.complete).length}/${results.length} · prices right ${results.filter(r => r.pricesRight).length}/${results.length}`);
    // Acceptance (docs/prompt-grupimi-i-varianteve.md): same-price variants on one line in at least 9 of 10.
    expect(grouped / Math.max(1, results.length)).toBeGreaterThanOrEqual(0.9);
  });
});
