import { describe, expect, it } from "vitest";
import { renderPriceSlots } from "@/lib/products/entity-bridge";
import type { GroundedProduct } from "@/lib/agents/business-grounding";
import { judgeVariantReply, runVariantEvaluation, variantCase, variantFixtures, variantMessages, type VariantCompose, type VariantIntent } from "./variant-groups-test-support";

// The live evaluation's judge, proven on replies written by hand: it must reject what is incomplete, wrongly priced
// or tied to the wrong variants, and must not reject a natural reply. The reply texts are test data.
const products = Object.fromEntries(await Promise.all((Object.keys(variantFixtures) as (keyof typeof variantFixtures)[])
  .map(async name => [name, await variantFixtures[name].product()] as const))) as Record<keyof typeof variantFixtures, GroundedProduct>;
const judge = (name: keyof typeof variantFixtures, intent: VariantIntent, raw: string, asked?: Record<string, string>[]) => {
  const product = products[name];
  return judgeVariantReply(raw, renderPriceSlots(raw, [product]), variantCase(name, product, intent, asked));
};
const slot = (name: keyof typeof variantFixtures, slotName?: string) => `[[price:${products[name].id}${slotName === undefined ? "" : `:${slotName}`}]]`;

describe("the evaluation's own data", () => {
  it("gives the model each entry of several variants its own slot name, and keeps every variant's", () => {
    expect(products.puzzle.variants).toBe("Formati [40×30 cm · 48 copëza | 40×30 cm · 108 copëza] (#1): 2700 ALL; Formati [32×22 cm · 24 copëza | 32×22 cm · 54 copëza | 32×22 cm · 96 copëza] (#2): 2200 ALL");
    expect(products.puzzle.variantPrices).toMatchObject({ "#1": 2700, "#2": 2200, "32×22 cm · 54 copëza": 2200, "40×30 cm · 108 copëza": 2700 });
    expect(products.jacket.variants).toBe("Masa [S | L], Ngjyra E kuqe (#1): 1000 ALL; Masa [M | L | XL], Ngjyra Blu (#2): 1000 ALL; Masa S, Ngjyra Blu: 1200 ALL; Masa M, Ngjyra E kuqe: 1200 ALL");
    expect(variantCase("jacket", products.jacket, "all_prices").entriesPerPrice).toEqual({ 1000: 2, 1200: 2 });
  });
});

describe("all prices asked", () => {
  it("passes a grouped, complete reply in either language, a range and the entry's slot included", () => {
    const sq = `Kemi dy madhësi:\n• 32×22 cm me 24, 54 ose 96 copëza: ${slot("puzzle", "#2")}\n• 40×30 cm me 48 ose 108 copëza: ${slot("puzzle", "#1")}`;
    expect(judge("puzzle", "all_prices", sq)).toMatchObject({ correct: true, complete: true, grouped: true, failures: [] });
    const en = `Sizes 2–8: white ${slot("shirt", "#1")}, blue ${slot("shirt", "#2")}.\nSizes 10 and 12, any colour: ${slot("shirt", "#3")}.`;
    expect(judge("shirt", "all_prices", en)).toMatchObject({ correct: true, complete: true, grouped: true });
  });

  it("accepts a variant's own slot, and reports a line per variant as not grouped", () => {
    const perVariant = ["24", "54", "96"].map(pieces => `• ${pieces} copëza: ${slot("puzzle", `32×22 cm · ${pieces} copëza`)}`).join("\n")
      + `\n• 48 ose 108 copëza: ${slot("puzzle", "#1")}`;
    expect(judge("puzzle", "all_prices", perVariant)).toMatchObject({ correct: true, complete: true, grouped: false });
  });

  it("is not complete when no price is given at all, nor when a variant is left out", () => {
    expect(judge("puzzle", "all_prices", "Kemi puzzle në dy madhësi. Cilën dëshironi?")).toMatchObject({ complete: false, grouped: null });
    expect(judge("puzzle", "all_prices", `24, 54 ose 96 copëza: ${slot("puzzle", "#2")}; 48 copëza: ${slot("puzzle", "40×30 cm · 48 copëza")}`)).toMatchObject({ correct: true, complete: false });
    expect(judge("puzzle", "all_prices", `Puzzle kushton ${slot("puzzle")}.`)).toMatchObject({ correct: true, complete: false });
  });

  it("rejects a price tied to the wrong variants", () => {
    const swapped = `24, 54 ose 96 copëza: ${slot("puzzle", "#1")}\n48 ose 108 copëza: ${slot("puzzle", "#2")}`;
    const verdict = judge("puzzle", "all_prices", swapped);
    expect(verdict.correct).toBe(false);
    expect(verdict.failures.join("; ")).toContain("priced 2700, is 2200");
  });

  it("rejects a size range said at one colour's price when the other colour costs more", () => {
    const verdict = judge("shirt", "all_prices", `Masat 2 deri 8: ${slot("shirt", "#1")}\nMasat 10 dhe 12: ${slot("shirt", "#3")}`);
    expect(verdict.correct).toBe(false);
    expect(verdict.failures.join("; ")).toContain("\"Blu\"");
  });

  it("rejects a combination that does not exist, and two entries joined into one set of alternatives", () => {
    expect(judge("jacket", "all_prices", `Masat L dhe XL në të kuqe: ${slot("jacket", "#1")}`).failures.join("; ")).toContain("does not exist");
    const joined = judge("jacket", "all_prices", `S, M dhe L, të kuqe ose blu: ${slot("jacket", "#1")}`);
    expect(joined.correct).toBe(false);
    const right = `E kuqe, masat S dhe L: ${slot("jacket", "#1")}\nBlu, masat M, L dhe XL: ${slot("jacket", "#2")}\nBlu S: ${slot("jacket", "S, Blu")}\nE kuqe M: ${slot("jacket", "M, E kuqe")}`;
    expect(judge("jacket", "all_prices", right)).toMatchObject({ correct: true, complete: true, grouped: true });
  });

  it("rejects a price the model wrote itself, an invalid slot and a slot name shown to the customer", () => {
    expect(judge("puzzle", "all_prices", "24, 54 ose 96 copëza: 2200 Lek").failures).toContain("amount 2200 written outside a slot");
    const invalid = judge("puzzle", "all_prices", `A4: ${slot("puzzle", "A4")}`);
    expect(invalid).toMatchObject({ correct: false, invalidSlots: 1 });
    const foreign = judge("puzzle", "all_prices", `24 copëza: [[price:00000000-0000-4000-8000-000000000000:#2]]`);
    expect(foreign.invalidSlots).toBe(1);
    const leaked = judgeVariantReply(`24 copëza: ${slot("puzzle", "#2")}`, "24 copëza (#2): 2200 Lek", variantCase("puzzle", products.puzzle, "all_prices"));
    expect(leaked.failures).toContain("a slot or slot name reaches the customer");
  });

  it("reads the live run's replies (2026-12-18) as the customer would: a product name slot and a heading", () => {
    const product = "[[product:44444444-4444-4444-8444-444444444444]]";
    const shirt = `Përshëndetje!\n\n${product} është prej pambuku.\n\n• Masat 2, 4, 6, 8 në të bardhë: ${slot("shirt", "#1")}\n• Masat 2, 4, 6, 8 në blu: ${slot("shirt", "#2")}\n• Masat 10 dhe 12 në të bardhë ose blu: ${slot("shirt", "#3")}`;
    expect(judge("shirt", "all_prices", shirt)).toMatchObject({ correct: true, complete: true, grouped: true, failures: [] });
    // A heading prices the lines under it, for its colour only: the reply is right but leaves white out.
    const blueOnly = `${product} është prej pambuku.\n\nPër ngjyrën blu:\n• Masat 2, 4, 6 dhe 8: ${slot("shirt", "#2")}\n• Masat 10 dhe 12: ${slot("shirt", "#3")}`;
    expect(judge("shirt", "all_prices", blueOnly)).toMatchObject({ correct: true, complete: false });
    // A blank line ends the heading: the lines after it name all colours again.
    const ended = `Për ngjyrën blu:\n• Masat 10 dhe 12: ${slot("shirt", "#3")}\n\n• Masat 2, 4, 6 dhe 8: ${slot("shirt", "#2")}`;
    expect(judge("shirt", "all_prices", ended).failures.join("; ")).toContain("priced 1300, is 1200");
    // A price written beside a product slot is still a price the model wrote.
    expect(judge("puzzle", "all_prices", `${product}\n• 24, 54 ose 96 copëza: 2200 ALL`).failures).toEqual(["amount 2200 written outside a slot"]);
  });

  it("rejects a price with no variant named beside it", () => {
    expect(judge("puzzle", "all_prices", `Çmimi: ${slot("puzzle", "#2")}`).failures.join("; ")).toContain("no variant named");
  });
});

describe("some variants asked", () => {
  const asked = [{ format: "32×22 cm · 54 copëza" }];
  it("passes the asked variant's price alone, or with its group", () => {
    expect(judge("puzzle", "subset", `Me 54 copëza kushton ${slot("puzzle", "32×22 cm · 54 copëza")}.`, asked)).toMatchObject({ correct: true, complete: true, focused: true });
    expect(judge("puzzle", "subset", `24, 54 ose 96 copëza kushtojnë njësoj: ${slot("puzzle", "#2")}.`, asked)).toMatchObject({ correct: true, complete: true, focused: true });
  });
  it("is not complete without the asked price, and not focused when it lists every variant", () => {
    expect(judge("puzzle", "subset", `48 copëza: ${slot("puzzle", "40×30 cm · 48 copëza")}`, asked)).toMatchObject({ complete: false });
    expect(judge("puzzle", "subset", `24, 54 ose 96 copëza: ${slot("puzzle", "#2")}\n48 ose 108 copëza: ${slot("puzzle", "#1")}`, asked)).toMatchObject({ complete: true, focused: false });
  });
});

describe("interest in buying", () => {
  it("accepts a question back without prices", () => {
    expect(judge("puzzle", "purchase_interest", "Me kënaqësi! Çfarë madhësie ju intereson?")).toMatchObject({ correct: true, complete: true, grouped: null });
  });
  it("requires every variant once it lists them, at their right prices", () => {
    expect(judge("puzzle", "purchase_interest", `Kemi 24 ose 54 copëza: ${slot("puzzle", "#2")}. Cilin doni?`)).toMatchObject({ complete: false });
    expect(judge("shirt", "purchase_interest", `Për 10 dhe 12, të bardhë ose blu: ${slot("shirt", "#3")}; 2–8 të bardha ${slot("shirt", "#1")}, blu ${slot("shirt", "#2")}. Çfarë mase?`))
      .toMatchObject({ correct: true, complete: true, grouped: true });
  });
});

describe("the run", () => {
  // Hand-written replies for every message of the evaluation: a model that groups, and one that lists each variant.
  const good: Record<string, string> = {
    "sa kushtojn keto puzzle?": `24, 54 ose 96 copëza (32×22 cm): ${slot("puzzle", "#2")}\n48 ose 108 copëza (40×30 cm): ${slot("puzzle", "#1")}`,
    "how much are the puzzles?": `24, 54 or 96 pieces: ${slot("puzzle", "#2")}; 48 or 108 pieces: ${slot("puzzle", "#1")}`,
    "sa kushton puzzle me 54 copëza?": `Me 54 copëza: ${slot("puzzle", "32×22 cm · 54 copëza")}.`,
    "how much is the 108 piece one?": `The 108 piece one is ${slot("puzzle", "40×30 cm · 108 copëza")}.`,
    "dua një puzzle": "Me kënaqësi! Çfarë madhësie dëshironi?",
    "I'd like a puzzle": "Great! Which size would you like?",
    "sa kushton bluza?": `Masat 2–8: e bardhë ${slot("shirt", "#1")}, blu ${slot("shirt", "#2")}\nMasat 10 dhe 12: ${slot("shirt", "#3")}`,
    "how much is the t-shirt?": `Sizes 2 to 8: white ${slot("shirt", "#1")}, blue ${slot("shirt", "#2")}\nSizes 10 and 12: ${slot("shirt", "#3")}`,
    "sa kushton e bardha masa 4?": `E bardha në masën 4: ${slot("shirt", "4, E bardhë")}.`,
    "how much is a blue one in size 10?": `Blue in size 10: ${slot("shirt", "10, Blu")}.`,
    "dua një bluzë për vajzën": "Sa vjeç është vajza?",
    "I'd like a t-shirt for my son": "How old is he?",
    "çfarë masash dhe ngjyrash keni dhe sa kushtojnë?": `E kuqe, S dhe L: ${slot("jacket", "#1")}\nBlu, M, L dhe XL: ${slot("jacket", "#2")}\nBlu S: ${slot("jacket", "S, Blu")}\nE kuqe M: ${slot("jacket", "M, E kuqe")}`,
    "what sizes and colours do you have, and how much are they?": `Red, S and L: ${slot("jacket", "#1")}\nBlue, M, L and XL: ${slot("jacket", "#2")}\nBlue S: ${slot("jacket", "S, Blu")}\nRed M: ${slot("jacket", "M, E kuqe")}`,
    "sa kushton xhaketa M blu?": `M blu: ${slot("jacket", "M, Blu")}.`,
    "how much is the red one in M?": `Red M: ${slot("jacket", "M, E kuqe")}.`,
    "dua një xhaketë shiu": "Çfarë mase ju duhet?",
    "I'd like a rain jacket": "Which size do you need?",
  };
  const fake = (replies: Record<string, string>, after?: (message: string) => void): VariantCompose & { calls: number } => {
    const compose = Object.assign(async ({ message, capture }: Parameters<VariantCompose>[0]) => {
      compose.calls++;
      capture("validated", { answer: replies[message] });
      after?.(message);
      return { inputTokens: 10_000, outputTokens: 300 };
    }, { calls: 0 });
    return compose;
  };
  const run = (compose: VariantCompose, budgetUsd = 1) => runVariantEvaluation({ compose, repeats: 2, budgetUsd, rate: { input: 0.2, output: 1.2 },
    worst: { inputTokens: 25_000, outputTokens: 2_200 }, render: (raw, product) => renderPriceSlots(raw, [product]) });

  it("covers every message, makes one call per generation and accepts replies that meet the criteria", async () => {
    expect(Object.keys(good).sort()).toEqual(variantMessages.map(m => m.message).sort());
    const compose = fake(good);
    const report = await run(compose);
    expect(report).toMatchObject({ calls: 36, maxCalls: 36, notRun: 0, errors: 0, invalidSlots: 0, accepted: true, reasons: [] });
    expect(compose.calls).toBe(36);
    expect(report.spentUsdUpperBound).toBeCloseTo(36 * (10_000 * 0.2 + 300 * 1.2) / 1e6, 6);
  });

  it("rejects a model that lists each variant on its own line, and one that leaves a variant out", async () => {
    const perVariant = { ...good, "sa kushtojn keto puzzle?": ["24", "54", "96"].map(n => `${n} copëza: ${slot("puzzle", `32×22 cm · ${n} copëza`)}`).join("\n") + `\n48 ose 108 copëza: ${slot("puzzle", "#1")}`,
      "how much are the puzzles?": ["24", "54", "96"].map(n => `${n} pieces: ${slot("puzzle", `32×22 cm · ${n} copëza`)}`).join("\n") + `\n48 or 108 pieces: ${slot("puzzle", "#1")}` };
    expect((await run(fake(perVariant))).reasons).toEqual(["grouped 8/12, needs 90%"]);
    const missing = { ...good, "how much are the puzzles?": `24, 54 or 96 pieces: ${slot("puzzle", "#2")}` };
    expect((await run(fake(missing))).reasons).toEqual(["2 replies not complete"]);
  });

  it("never passes the budget: it stops before a call that could", async () => {
    const compose = fake(good);
    const report = await run(compose, 0.02);
    expect(report.spentUsdUpperBound).toBeLessThanOrEqual(0.02);
    expect(compose.calls).toBe(report.calls);
    expect(report.calls).toBeLessThan(36);
    expect(report.notRun).toBe(36 - report.calls);
    expect(report.accepted).toBe(false);
  });

  it("judges a reply the server refused for its slot without composing it again, and counts a failed call at its worst cost", async () => {
    const invalid = { ...good, "how much are the puzzles?": `All sizes: ${slot("puzzle", "all sizes")}` };
    const refusing = fake(invalid, message => { if (message === "how much are the puzzles?") throw new Error("invalid_catalog_slot"); });
    const report = await run(refusing);
    expect(refusing.calls).toBe(36);
    expect(report).toMatchObject({ calls: 36, invalidSlots: 2, errors: 0, accepted: false });
  });

  it("stops at the first call that fails without a reply, and says what the provider said", async () => {
    const failing = Object.assign(async () => {
      failing.calls++;
      throw Object.assign(new Error("reply_provider"), { cause: { status: 401, code: "invalid_api_key", type: "invalid_request_error", message: "Incorrect API key provided" } });
    }, { calls: 0 });
    const failed = await run(failing, 0.3);
    expect(failing.calls).toBe(1);
    expect(failed).toMatchObject({ calls: 1, errors: 1, notRun: 35, accepted: false });
    expect(failed.rows[0].error).toBe("reply_provider (401 invalid_api_key invalid_request_error: Incorrect API key provided)");
    expect(failed.reasons[0]).toBe("35 generations not run (stopped after a provider failure)");
    expect(failed.spentUsdUpperBound).toBeCloseTo((25_000 * 0.2 + 2_200 * 1.2) / 1e6, 6);
  });
});
