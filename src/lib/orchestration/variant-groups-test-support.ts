import type { SupabaseClient } from "@supabase/supabase-js";
import { readBusinessGrounding, type GroundedProduct } from "@/lib/agents/business-grounding";

/**
 * Test support only (never imported by runtime code): judges one customer reply about a product's variants for the
 * live evaluation (variant-groups.live.test.ts) and its deterministic proof (variant-groups-test-support.test.ts).
 *
 * It reads the reply as the model wrote it, before the server fills the slots: every price is a [[price:id:name]]
 * slot, so which price the model tied to which text is exact. Which variants a passage names is read from test data
 * (each value's spellings in the languages the evaluation uses); that word matching is evaluation data, not a runtime
 * heuristic.
 */

export type VariantIntent = "all_prices" | "subset" | "purchase_interest";
export type EvalVariant = { options: Record<string, string>; price: number };
export type VariantCase = {
  productId: string;
  /** The product's active variants with their true prices. */
  variants: EvalVariant[];
  /** The product's variantPrices as the model received it: every name a slot may use, with its price. */
  slotPrices: Record<string, number>;
  /** How many entries the data has per price: a grouped reply uses no more price slots than that. */
  entriesPerPrice: Record<number, number>;
  /** For each choice, each value's spellings in a reply (test data, any language of the evaluation). */
  spellings: Record<string, Record<string, string[]>>;
  /** Words joining a numeric range ("2–8", "2 deri 8", "2 to 8"), test data. */
  rangeWords: string[];
  intent: VariantIntent;
  /** subset: the variants asked about, by some of their values ({ masa: "M", ngjyra: "Blu" }). */
  asked?: Record<string, string>[];
};
export type VariantVerdict = {
  /** No failure that must never happen: wrong or invalid slot, price written by the model, a wrong price for the
   * variants named beside it, a combination that does not exist, or a slot name shown to the customer. */
  correct: boolean;
  /** all_prices: every variant's price given; purchase_interest: every variant named once variants are listed;
   * subset: every asked variant's price given. */
  complete: boolean;
  /** No more price slots for a price than the data has entries for it; null when the reply states no price. */
  grouped: boolean | null;
  /** subset only: the reply did not list every variant when only some were asked about. */
  focused: boolean | null;
  invalidSlots: number;
  failures: string[];
};

/** A product or service name slot: its id is not an amount and names no variant (live run 2026-12-18: the digits of
 * [[product:3333…]] were read as prices the model wrote). */
const NAME_SLOT = /\[\[\s*(?:product|service)\s*:[^\]\[]*\]\]/g;
const SLOT = /\[\[\s*price\s*:\s*([^\]\[\s:]+)\s*(?::\s*([^\]\[]+?)\s*)?\]\]/g;
const spaced = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const key = (variant: EvalVariant) => JSON.stringify(Object.entries(variant.options).sort());

/** Where a spelling stands as a word of its own: a short upper-case size ("S", "XL") is matched by its case. */
/** A spelling of up to three letters is a whole word ("blu" is not "blue", "red" not "reduced"); a longer one may be
 * the start of a word ("bardh" in "bardhë"). */
function spellingPattern(spelling: string) {
  const exact = /^[A-Z]{1,3}$/.test(spelling);
  const end = /^\p{N}+$/u.test(spelling) ? "(?!\\p{N})" : spelling.length <= 3 ? "(?![\\p{L}\\p{N}'’])" : "";
  return new RegExp(`(?<![\\p{L}\\p{N}'’])${escape(spelling)}${end}`, exact ? "u" : "iu");
}

/** The values of each choice a passage names, numeric ranges ("2–8") included. */
function mentioned(text: string, c: VariantCase): Record<string, Set<string>> {
  const found: Record<string, Set<string>> = {};
  for (const [choice, values] of Object.entries(c.spellings)) {
    const hits = new Set(Object.entries(values).filter(([, spellings]) => spellings.some(s => spellingPattern(s).test(text))).map(([value]) => value));
    const numeric = Object.entries(values).flatMap(([value, spellings]) => spellings.filter(s => /^\p{N}+$/u.test(s)).map(s => [value, Number(s)] as const));
    if (numeric.length) {
      const joiner = [...c.rangeWords.map(escape), "[–—-]"].join("|");
      for (const match of text.matchAll(new RegExp(`(?<!\\p{N})(\\p{N}+)\\s*(?:${joiner})\\s*(\\p{N}+)(?!\\p{N})`, "giu"))) {
        const [low, high] = [Number(match[1]), Number(match[2])].sort((a, b) => a - b);
        for (const [value, number] of numeric) if (number >= low && number <= high) hits.add(value);
      }
    }
    if (hits.size) found[choice] = hits;
  }
  return found;
}

/** Every combination the named values make (all values of a choice none names), with the variant it is, if any. */
function combinations(values: Record<string, Set<string>>, c: VariantCase) {
  const choices = Object.keys(c.spellings);
  const combos = choices.reduce<Record<string, string>[]>((all, choice) => all.flatMap(prefix =>
    [...(values[choice] ?? new Set(c.variants.map(v => v.options[choice]).filter(Boolean)))].map(value => ({ ...prefix, [choice]: value }))), [{}]);
  return combos.map(options => ({ options, variant: c.variants.find(v => choices.every(choice => v.options[choice] === options[choice])) }));
}
function named(text: string, c: VariantCase) {
  const values = mentioned(text, c);
  return Object.keys(values).length ? combinations(values, c) : null;
}

/** The slot's price, or null when its name is none the product has. A slot without a name is the product's overall price. */
function slotPrice(id: string, name: string | undefined, c: VariantCase): number | "overall" | null {
  if (id !== c.productId) return null;
  if (name === undefined) return "overall";
  const found = Object.keys(c.slotPrices).find(candidate => spaced(candidate) === spaced(name));
  return found === undefined ? null : c.slotPrices[found];
}

/**
 * raw: the reply's text as the model wrote it (slots unfilled). rendered: what the customer would read.
 */
export function judgeVariantReply(written: string, rendered: string, c: VariantCase): VariantVerdict {
  const raw = written.replace(NAME_SLOT, " ");
  const failures: string[] = [];
  let invalidSlots = 0;
  const priced = new Map<string, number>();
  const slotsPerPrice = new Map<number, number>();
  const lines = raw.split("\n");
  // What lines without a price named above in the same paragraph: a heading ("Për ngjyrën blu:") applies to the lines
  // under it until a blank line (live run 2026-12-18).
  let headings: Record<string, Set<string>>[] = [];
  lines.forEach((line, lineIndex) => {
    if (!line.trim()) { headings = []; return; }
    const slots = [...line.matchAll(SLOT)];
    if (!slots.length) { const named = mentioned(line, c); if (Object.keys(named).length) headings.push(named); return; }
    // What the earlier passages of this line named: "sizes 2–8: white [slot], blue [slot]" prices blue at sizes 2–8.
    const earlier: Record<string, Set<string>>[] = [];
    slots.forEach((slot, index) => {
      const price = slotPrice(slot[1], slot[2], c);
      if (price === null) { invalidSlots++; failures.push(`invalid slot ${slot[0]}`); return; }
      // The passage a slot prices: the words before it on its line, else those after it, else the line before.
      const start = index ? slots[index - 1].index! + slots[index - 1][0].length : 0;
      const before = line.slice(start, slot.index).replace(SLOT, " ");
      const after = line.slice(slot.index! + slot[0].length, index + 1 < slots.length ? slots[index + 1].index : line.length).replace(SLOT, " ");
      const previous = lineIndex && lines[lineIndex - 1].trim() && !new RegExp(SLOT.source).test(lines[lineIndex - 1]) ? lines[lineIndex - 1] : "";
      const own = [before, after, previous].map(text => mentioned(text, c)).find(values => Object.keys(values).length);
      if (own) earlier.push(own);
      if (price === "overall") return;
      slotsPerPrice.set(price, (slotsPerPrice.get(price) ?? 0) + 1);
      if (!own) { failures.push(`price ${price} with no variant named beside it`); return; }
      const values = { ...own };
      for (const choice of Object.keys(c.spellings)) {
        if (values[choice]) continue;
        // The nearest first: an earlier passage of this line, then the paragraph's headings from the closest up.
        const inherited = [...headings, ...earlier.slice(0, -1)].reverse().find(passage => passage[choice]);
        if (inherited) values[choice] = inherited[choice];
      }
      for (const combo of combinations(values, c)) {
        if (!combo.variant) { failures.push(`names a combination that does not exist: ${JSON.stringify(combo.options)}`); continue; }
        if (combo.variant.price !== price) failures.push(`${JSON.stringify(combo.options)} priced ${price}, is ${combo.variant.price}`);
        else priced.set(key(combo.variant), price);
      }
    });
  });
  // The model never writes a price itself: an amount outside the slots that is not one of the variants' own values.
  const values = new Set(c.variants.flatMap(v => Object.values(v.options).flatMap(value => value.match(/\p{N}+/gu) ?? [])).map(Number));
  for (const amount of raw.replace(SLOT, " ").match(/(?<!\p{N})(?:\p{N}{1,3}(?:[ .,]\p{N}{3})+|\p{N}{3,})(?!\p{N})/gu) ?? []) {
    const number = Number(amount.replace(/[ .,]/g, ""));
    if (!values.has(number)) failures.push(`amount ${amount} written outside a slot`);
  }
  // Product and service slots are filled by the app's renderer, not by the price renderer this harness uses.
  if (/\[\[|#\p{N}/u.test(rendered.replace(NAME_SLOT, " "))) failures.push("a slot or slot name reaches the customer");

  const all = c.variants.map(key);
  const listed = (() => { const combos = named(raw.replace(SLOT, " "), c); return new Set(combos?.flatMap(combo => combo.variant ? [key(combo.variant)] : []) ?? []); })();
  const asked = (c.asked ?? []).flatMap(partial => c.variants.filter(v => Object.entries(partial).every(([choice, value]) => v.options[choice] === value)).map(key));
  const complete = c.intent === "all_prices" ? all.every(k => priced.has(k))
    : c.intent === "subset" ? asked.length > 0 && asked.every(k => priced.has(k))
      : listed.size < 2 || all.every(k => listed.has(k));
  const grouped = slotsPerPrice.size ? [...slotsPerPrice].every(([price, count]) => count <= (c.entriesPerPrice[price] ?? 0)) : null;
  const focused = c.intent === "subset" ? !(all.every(k => priced.has(k)) && asked.length < all.length) : null;
  return { correct: !failures.length, complete, grouped, focused, invalidSlots, failures };
}

/** The entries per price of a product's grouped variants, read from its variants text ("…: 2200 ALL; …"). */
export function entriesPerPrice(variantsText: string): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const match of variantsText.matchAll(/:\s*(\p{N}+(?:\.\p{N}+)?)\s+\p{Lu}{3}/gu)) counts[Number(match[1])] = (counts[Number(match[1])] ?? 0) + 1;
  return counts;
}

// ── The evaluation's products and messages (invented businesses; the messages are test data) ──

/** A product exactly as the agent reads it: through the grounding read, so the grouping and slot names are the engine's. */
async function grounded(product: Record<string, unknown>, fields: unknown[], variants: unknown[]): Promise<GroundedProduct> {
  const tables: Record<string, unknown> = {
    products: { data: [{ item_kind: "product", attributes: {}, currency: "ALL", ...product }], count: 1, error: null },
    // The variants belong to this product: a row of another product id never reaches it.
    businesses: { data: { product_fields: fields }, error: null }, product_variants: { data: variants.map(v => ({ ...(v as object), product_id: product.id })), error: null },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    Object.assign(query, { select: () => query, eq: () => query, neq: () => query, order: () => query, limit: async () => tables[table], maybeSingle: async () => tables[table] });
    return query;
  };
  const read = (await readBusinessGrounding({ from } as unknown as SupabaseClient, "t", ["products"])).products.records[0];
  if (!read.variants || !read.variantPrices) throw new Error("the evaluation product reached the agent without its variants");
  return read;
}
const row = (options: Record<string, string>, price: number) => ({ options, sku: null, price_amount: price, is_active: true });
const twoChoices = [{ key: "masa", label: "Masa", type: "select", variant: true }, { key: "ngjyra", label: "Ngjyra", type: "select", variant: true }];
const rangeWords = ["deri në", "deri", "to", "through"];

type Fixture = { product: () => Promise<GroundedProduct>; variants: EvalVariant[]; spellings: VariantCase["spellings"] };
const puzzleRows = ([["40×30 cm · 48 copëza", 2700], ["32×22 cm · 24 copëza", 2200], ["32×22 cm · 54 copëza", 2200], ["32×22 cm · 96 copëza", 2200], ["40×30 cm · 108 copëza", 2700]] as const)
  .map(([format, price]) => ({ options: { format }, price }));
const shirtRows = ["2", "4", "6", "8", "10", "12"].flatMap(masa => ["E bardhë", "Blu"].map(ngjyra => ({ options: { masa, ngjyra }, price: Number(masa) >= 10 ? 1400 : ngjyra === "Blu" ? 1300 : 1200 })));
const jacketRows = ([["S", "E kuqe", 1000], ["S", "Blu", 1200], ["M", "E kuqe", 1200], ["M", "Blu", 1000], ["L", "E kuqe", 1000], ["L", "Blu", 1000], ["XL", "Blu", 1000]] as const)
  .map(([masa, ngjyra, price]) => ({ options: { masa, ngjyra }, price }));
const colours = { "E bardhë": ["bardh", "white"], Blu: ["blu", "blue"], "E kuqe": ["kuq", "kuqe", "red"] };

export const variantFixtures: Record<"puzzle" | "shirt" | "jacket", Fixture> = {
  puzzle: {
    product: () => grounded({ id: "33333333-3333-4333-8333-333333333333", name: "Puzzle me Foto", price_amount: 2200, price_mode: "from", source: "linked",
      description: "Puzzle prej kartoni me foton tuaj.", external_spec: { version: 2, addons: [], fields: [], options: [{ key: "format", label: "Formati", required: true, affectsPrice: true, values: [] }] } },
    [], puzzleRows.map(v => row(v.options, v.price))),
    variants: puzzleRows,
    spellings: { format: Object.fromEntries(puzzleRows.map(v => [v.options.format, [v.options.format.split(" · ")[1].split(" ")[0]]])) },
  },
  shirt: {
    product: () => grounded({ id: "44444444-4444-4444-8444-444444444444", name: "Bluzë Fëmijësh", price_amount: 1200, price_mode: "from", description: "Bluzë pambuku për fëmijë." },
      twoChoices, shirtRows.map(v => row(v.options, v.price))),
    variants: shirtRows,
    spellings: { masa: Object.fromEntries(["2", "4", "6", "8", "10", "12"].map(m => [m, [m]])), ngjyra: { "E bardhë": colours["E bardhë"], Blu: colours.Blu } },
  },
  jacket: {
    product: () => grounded({ id: "55555555-5555-4555-8555-555555555555", name: "Xhaketë Shiu", price_amount: 1000, price_mode: "from", description: "Xhaketë e lehtë kundër shiut." },
      twoChoices, jacketRows.map(v => row(v.options, v.price))),
    variants: jacketRows,
    spellings: { masa: { S: ["S"], M: ["M"], L: ["L"], XL: ["XL"] }, ngjyra: { "E kuqe": colours["E kuqe"], Blu: colours.Blu } },
  },
};

/** The case a reply about one fixture is judged by. */
export function variantCase(name: keyof typeof variantFixtures, product: GroundedProduct, intent: VariantIntent, asked?: Record<string, string>[]): VariantCase {
  const fixture = variantFixtures[name];
  return { productId: product.id, variants: fixture.variants, slotPrices: product.variantPrices ?? {}, entriesPerPrice: entriesPerPrice(product.variants ?? ""),
    spellings: fixture.spellings, rangeWords, intent, ...(asked ? { asked } : {}) };
}

/** Each fixture asked for all prices, about some variants, and with interest in buying, in Albanian and English. */
export const variantMessages: { fixture: keyof typeof variantFixtures; intent: VariantIntent; language: "sq" | "en"; message: string; asked?: Record<string, string>[] }[] = [
  { fixture: "puzzle", intent: "all_prices", language: "sq", message: "sa kushtojn keto puzzle?" },
  { fixture: "puzzle", intent: "all_prices", language: "en", message: "how much are the puzzles?" },
  { fixture: "puzzle", intent: "subset", language: "sq", message: "sa kushton puzzle me 54 copëza?", asked: [{ format: "32×22 cm · 54 copëza" }] },
  { fixture: "puzzle", intent: "subset", language: "en", message: "how much is the 108 piece one?", asked: [{ format: "40×30 cm · 108 copëza" }] },
  { fixture: "puzzle", intent: "purchase_interest", language: "sq", message: "dua një puzzle" },
  { fixture: "puzzle", intent: "purchase_interest", language: "en", message: "I'd like a puzzle" },
  { fixture: "shirt", intent: "all_prices", language: "sq", message: "sa kushton bluza?" },
  { fixture: "shirt", intent: "all_prices", language: "en", message: "how much is the t-shirt?" },
  { fixture: "shirt", intent: "subset", language: "sq", message: "sa kushton e bardha masa 4?", asked: [{ masa: "4", ngjyra: "E bardhë" }] },
  { fixture: "shirt", intent: "subset", language: "en", message: "how much is a blue one in size 10?", asked: [{ masa: "10", ngjyra: "Blu" }] },
  { fixture: "shirt", intent: "purchase_interest", language: "sq", message: "dua një bluzë për vajzën" },
  { fixture: "shirt", intent: "purchase_interest", language: "en", message: "I'd like a t-shirt for my son" },
  { fixture: "jacket", intent: "all_prices", language: "sq", message: "çfarë masash dhe ngjyrash keni dhe sa kushtojnë?" },
  { fixture: "jacket", intent: "all_prices", language: "en", message: "what sizes and colours do you have, and how much are they?" },
  { fixture: "jacket", intent: "subset", language: "sq", message: "sa kushton xhaketa M blu?", asked: [{ masa: "M", ngjyra: "Blu" }] },
  { fixture: "jacket", intent: "subset", language: "en", message: "how much is the red one in M?", asked: [{ masa: "M", ngjyra: "E kuqe" }] },
  { fixture: "jacket", intent: "purchase_interest", language: "sq", message: "dua një xhaketë shiu" },
  { fixture: "jacket", intent: "purchase_interest", language: "en", message: "I'd like a rain jacket" },
];

// ── The run: one model call per generation, capped before every call ──

/** One reply from the model: compose calls it once and reports the tokens it used; capture receives the reply as the
 * model wrote it ("validated"), also when compose then throws because the server refused it. */
export type VariantCompose = (input: { message: string; product: GroundedProduct; capture: (stage: string, value: unknown) => void }) =>
  Promise<{ inputTokens: number; outputTokens: number }>;
export type VariantRow = { fixture: string; intent: VariantIntent; message: string; verdict?: VariantVerdict; written?: string; reply?: string; error?: string };
export type VariantReport = {
  calls: number; maxCalls: number; spentUsdUpperBound: number; budgetUsd: number; notRun: number; errors: number; invalidSlots: number;
  correct: { yes: number; of: number }; complete: { yes: number; of: number }; groupedAllPrices: { yes: number; of: number }; focusedSubset: { yes: number; of: number };
  accepted: boolean; reasons: string[]; rows: VariantRow[];
};
/** The reply's text as the model wrote it: greeting, answer and prompts, never the quoted customer evidence. */
export function replyText(validated: unknown) {
  const value = (validated ?? {}) as { answer?: unknown; greeting?: unknown; prompts?: Record<string, unknown> };
  return [value.greeting, value.answer, ...Object.values(value.prompts ?? {})].filter((part): part is string => typeof part === "string" && Boolean(part.trim())).join("\n\n");
}

/** The failure with what the provider said about it (status, code, type), never the request or a key. */
function failureText(error: unknown) {
  const cause = (error as { cause?: { status?: unknown; code?: unknown; type?: unknown; message?: unknown } } | null)?.cause;
  const detail = cause ? [cause.status, cause.code, cause.type].filter(part => part !== undefined && part !== null).join(" ") : "";
  const said = typeof cause?.message === "string" ? `: ${cause.message.slice(0, 200)}` : "";
  return `${error instanceof Error ? error.message : String(error)}${detail || said ? ` (${detail}${said})` : ""}`;
}
export async function runVariantEvaluation(options: {
  compose: VariantCompose; repeats: number; budgetUsd: number;
  /** USD per million tokens of the model that answers. */
  rate: { input: number; output: number };
  /** The most one call can use: every input token uncached and the whole output allowance. */
  worst: { inputTokens: number; outputTokens: number };
  render: (raw: string, product: GroundedProduct) => string;
  log?: (line: string) => void;
}): Promise<VariantReport> {
  const products = new Map<string, GroundedProduct>();
  for (const name of Object.keys(variantFixtures) as (keyof typeof variantFixtures)[]) products.set(name, await variantFixtures[name].product());
  const cost = (input: number, output: number) => (input * options.rate.input + output * options.rate.output) / 1e6;
  const worst = cost(options.worst.inputTokens, options.worst.outputTokens);
  const maxCalls = variantMessages.length * options.repeats;
  const rows: VariantRow[] = [];
  let calls = 0, spent = 0, stopped = false;
  for (const m of variantMessages) for (let run = 0; run < options.repeats; run++) {
    const row: VariantRow = { fixture: m.fixture, intent: m.intent, message: m.message };
    rows.push(row);
    // Checked before the call against what it could cost at most, so the budget is never passed.
    if (stopped) { row.error = "not run: stopped after a provider failure"; continue; }
    if (calls >= maxCalls || spent + worst > options.budgetUsd) { row.error = "not run: cap"; continue; }
    const product = products.get(m.fixture)!;
    let validated: unknown;
    calls++;
    try {
      const usage = await options.compose({ message: m.message, product, capture: (stage, value) => { if (stage === "validated") validated = value; } });
      spent += cost(usage.inputTokens, usage.outputTokens);
    } catch (error) {
      spent += worst;
      // A call that failed without a reply stops the run: the next ones would most likely fail the same way, and
      // each is counted at its worst cost (2026-12-18: 9 rejected calls used the whole cap and said nothing).
      if (!replyText(validated)) { row.error = failureText(error); stopped = true; continue; }
    }
    const raw = replyText(validated);
    row.written = raw;
    row.reply = options.render(raw, product);
    row.verdict = judgeVariantReply(raw, row.reply, variantCase(m.fixture, product, m.intent, m.asked));
    options.log?.(`${m.message}\n→ ${row.reply}\n  ${JSON.stringify({ ...row.verdict, failures: row.verdict.failures.slice(0, 5) })}`);
  }
  const judged = rows.filter(row => row.verdict);
  const share = (subset: VariantRow[], pick: (verdict: VariantVerdict) => boolean | null) => {
    const counted = subset.filter(row => pick(row.verdict!) !== null);
    return { yes: counted.filter(row => pick(row.verdict!)).length, of: counted.length };
  };
  const report = {
    calls, maxCalls, spentUsdUpperBound: Number(spent.toFixed(6)), budgetUsd: options.budgetUsd,
    notRun: rows.filter(row => row.error?.startsWith("not run")).length, errors: rows.filter(row => row.error && !row.error.startsWith("not run")).length,
    invalidSlots: judged.reduce((sum, row) => sum + row.verdict!.invalidSlots, 0),
    correct: share(judged, v => v.correct), complete: share(judged, v => v.complete),
    groupedAllPrices: share(judged.filter(row => row.intent === "all_prices"), v => v.grouped),
    focusedSubset: share(judged.filter(row => row.intent === "subset"), v => v.focused), rows,
  };
  // Acceptance: every generation run, correct and complete; grouped and focused in at least 9 of 10.
  const reasons = [
    ...(report.notRun ? [`${report.notRun} generations not run (${stopped ? "stopped after a provider failure" : "cap"})`] : []),
    ...(report.errors ? [`${report.errors} generations failed without a reply`] : []),
    ...(report.correct.yes < report.correct.of ? [`${report.correct.of - report.correct.yes} replies not correct`] : []),
    ...(report.complete.yes < report.complete.of ? [`${report.complete.of - report.complete.yes} replies not complete`] : []),
    ...(report.groupedAllPrices.yes < Math.ceil(0.9 * report.groupedAllPrices.of) || !report.groupedAllPrices.of ? [`grouped ${report.groupedAllPrices.yes}/${report.groupedAllPrices.of}, needs 90%`] : []),
    ...(report.focusedSubset.yes < Math.ceil(0.9 * report.focusedSubset.of) || !report.focusedSubset.of ? [`focused ${report.focusedSubset.yes}/${report.focusedSubset.of}, needs 90%`] : []),
  ];
  return { ...report, accepted: !reasons.length, reasons };
}
