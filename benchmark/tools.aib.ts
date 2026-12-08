/**
 * Dataset tools, run through the benchmark host (AIB_TASK chooses one):
 *   AIB_TASK=coverage           coverage matrix and gaps          -> <AIB_OUT>/coverage.json
 *   AIB_TASK=duplicates         lexical near-duplicates           -> <AIB_OUT>/duplicates.json
 *   AIB_TASK=ledger AIB_LEDGER=<file>   cumulative research spend by experiment, phase and kind (system, judge, generation)
 *   AIB_TASK=register-heldout   ids and hashes of .aib-heldout/ into benchmark/heldout-manifest.json
 *   AIB_TASK=generate AIB_SEED=<id> AIB_KIND=paraphrase|language|adversarial|industry [AIB_COUNT=3] [AIB_LANGUAGE=de]
 *     AIB_GENERATOR_MODEL=<model> AIB_ALLOW_PAID=1   drafts to benchmark/drafts/ (a paid call; refused without both)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { coverageOf } from "@/lib/benchmark/coverage";
import { loadDataset } from "@/lib/benchmark/dataset";
import { nearDuplicates } from "@/lib/benchmark/duplicates";
import { SUBSYSTEMS } from "@/lib/benchmark/taxonomy";
import { adapterFor } from "./adapters";
import { generateVariations, VARIATION_KINDS, type VariationKind } from "./generate";
import { registerHeldout } from "./heldout";
import { readLedger, totalsOf } from "./ledger";
import { realOpenAIKey } from "./host/setup";

const task = process.env.AIB_TASK;
const out = process.env.AIB_OUT ?? path.resolve(__dirname, "reports");

it.skipIf(!task)(`AIB tool ${task ?? "(none)"}`, async () => {
  const all = loadDataset();
  mkdirSync(out, { recursive: true });
  if (task === "coverage") {
    const supported = Object.fromEntries(SUBSYSTEMS.flatMap(s => { const a = adapterFor(s); return a ? [[s, a.dimensions]] : []; }));
    writeFileSync(path.join(out, "coverage.json"), JSON.stringify(coverageOf(all, supported), null, 1));
  } else if (task === "duplicates") {
    writeFileSync(path.join(out, "duplicates.json"), JSON.stringify(nearDuplicates(all), null, 1));
  } else if (task === "ledger") {
    if (!process.env.AIB_LEDGER) throw new Error("AIB_LEDGER must name the ledger file");
    console.info(JSON.stringify(totalsOf(readLedger(path.resolve(process.env.AIB_LEDGER))), null, 1));
  } else if (task === "register-heldout") {
    console.info(registerHeldout());
  } else if (task === "generate") {
    const seed = all.find(s => s.id === process.env.AIB_SEED);
    const kind = process.env.AIB_KIND as VariationKind;
    const model = process.env.AIB_GENERATOR_MODEL?.trim();
    if (!seed) throw new Error("AIB_SEED must name a repository scenario");
    if (!VARIATION_KINDS.includes(kind)) throw new Error(`AIB_KIND must be one of ${VARIATION_KINDS.join(", ")}`);
    if (process.env.AIB_ALLOW_PAID !== "1" || !realOpenAIKey || !model) throw new Error("Generation calls a paid model: set AIB_ALLOW_PAID=1, AIB_GENERATOR_MODEL and OPENAI_API_KEY after approval.");
    const { drafts } = await generateVariations({ seed, kind, count: Number(process.env.AIB_COUNT ?? 3), language: process.env.AIB_LANGUAGE, model, network: globalThis.fetch });
    console.info(drafts.map(d => `${d.scenario.id}: ${d.problems.length ? d.problems.join("; ") : "ok"}`).join("\n"));
  } else throw new Error(`unknown AIB_TASK ${task}`);
});
