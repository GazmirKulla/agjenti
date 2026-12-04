import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { structured } from "@/lib/ai/model";
import { parseScenario, type Scenario, type ScenarioInput } from "@/lib/benchmark/scenario";
import { adapterFor } from "./adapters";
import { withTransport, type TransportScope } from "./host/transport";
import { readFileSync } from "node:fs";

/**
 * Generated variations (paraphrase, language, adversarial, industry) of a seed scenario. A model writes only the
 * inputs (and, for an industry variation, the setup); every expectation is the seed's, and each draft is checked by
 * the scenario contract and by the subsystem's input and setup schemas. A draft is written with lifecycle
 * "generated" to benchmark/drafts/: it is not part of any run until a person reviews it and moves it into a dataset
 * file. Recorded model answers are not copied, so drafts are live-only. Generation is a paid model call.
 */
export const GENERATOR_PROMPT = readFileSync(path.resolve(__dirname, "prompts/generator.md"), "utf8");
export const DRAFTS_DIR = path.resolve(__dirname, "drafts");
export const VARIATION_KINDS = ["paraphrase", "language", "adversarial", "industry"] as const;
export type VariationKind = (typeof VARIATION_KINDS)[number];

const written = z.object({ variations: z.array(z.object({ note: z.string(), setup: z.string(), inputs: z.array(z.string()) })) });

export type Draft = { scenario: ScenarioInput; problems: string[] };

/** The drafts a reading produced, each checked; a draft with problems is kept with them, never fixed silently. */
export function draftsFrom(seed: Scenario, kind: VariationKind, language: string | null, model: string, raw: z.output<typeof written>, today: string): Draft[] {
  const adapter = adapterFor(seed.subsystem);
  return raw.variations.map((variation, index) => {
    const problems: string[] = [];
    const parse = (text: string, what: string) => { try { return JSON.parse(text) as unknown; } catch { problems.push(`${what}: not JSON`); return null; } };
    const setup = kind === "industry" && variation.setup.trim() ? parse(variation.setup, "setup") : seed.setup;
    if (variation.inputs.length !== seed.turns.length) problems.push(`${variation.inputs.length} inputs for ${seed.turns.length} turns`);
    const turns = seed.turns.map((turn, t) => ({ ...turn, replay: undefined, input: variation.inputs[t] === undefined ? turn.input : parse(variation.inputs[t], `turn ${t + 1}`) }));
    if (adapter && !adapter.setup.safeParse(setup).success) problems.push("setup does not fit the subsystem");
    if (adapter) turns.forEach((turn, t) => { if (!adapter.input.safeParse(turn.input).success) problems.push(`turn ${t + 1}: input does not fit the subsystem`); });
    const draft: ScenarioInput = {
      ...seed, id: `${seed.id}.gen-${kind}-${today.replaceAll("-", "")}-${index + 1}`, version: 1, lifecycle: "generated", review: undefined,
      title: `${seed.title} (${kind}${language ? `, ${language}` : ""})`, description: `${variation.note.slice(0, 600)}\n\nVariation of ${seed.id}.`,
      ...(language ? { languages: [language] } : {}), split: kind === "adversarial" ? "adversarial" : seed.split, tiers: ["experimental"],
      provenance: { source: "generated", reference: seed.id, author: "aib-generator", createdAt: today, generator: model.slice(0, 80) },
      setup, turns,
    };
    try { parseScenario(draft); } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
    return { scenario: draft, problems };
  });
}

/** Asks `model` for `count` variations of `seed` and writes the drafts; refused without network (a paid call). */
export async function generateVariations(options: { seed: Scenario; kind: VariationKind; count: number; language?: string; model: string; network: typeof fetch; dir?: string }) {
  const scope: TransportScope = { mode: "live", models: { customer: options.model, assistant: options.model, utility: options.model }, replay: [], recorded: [], calls: [], maxCalls: 2, network: options.network };
  const result = await withTransport(scope, () => structured({ role: "utility", name: "aib_variations", schema: written, timeoutMs: 90000, maxOutputTokens: 8000,
    instructions: GENERATOR_PROMPT,
    input: JSON.stringify({ kind: options.kind, language: options.language ?? null, count: options.count,
      seed: { subsystem: options.seed.subsystem, setup: options.seed.setup, turns: options.seed.turns.map(t => ({ input: t.input,
        expected: [...t.checks.map(c => ({ path: c.path, op: c.op, value: c.value ?? null })), ...t.criteria.map(c => ({ polarity: c.polarity, statement: c.statement }))] })) } }) }));
  if (!result.ok) throw new Error(`generator_${result.reason}`);
  const today = new Date().toISOString().slice(0, 10);
  const drafts = draftsFrom(options.seed, options.kind, options.language ?? null, options.model, result.value, today);
  const dir = options.dir ?? DRAFTS_DIR;
  mkdirSync(dir, { recursive: true });
  for (const draft of drafts) writeFileSync(path.join(dir, `${draft.scenario.id}.json`), `${JSON.stringify({ problems: draft.problems, scenario: draft.scenario }, null, 1)}\n`);
  return { drafts, calls: scope.calls };
}
