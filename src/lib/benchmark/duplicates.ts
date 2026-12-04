import type { Scenario } from "./scenario";
import { stableJson } from "./scenario";

/**
 * Lexical near-duplicates in the dataset: two scenarios of the same subsystem with the same setup, the same
 * expectations and the same recorded readings, whose inputs share most of their character trigrams (what a generated
 * variation that only changes punctuation looks like). Scenarios that expect different things are never duplicates. This is dataset hygiene (a generated variation that only changes
 * punctuation adds no coverage), not a reading of meaning: two inputs that mean the same in other words are not
 * found here. A semantic check needs embeddings, which are a paid model call and are not run by default.
 */
export const NEAR_DUPLICATE_THRESHOLD = 0.85;

function trigrams(text: string): Set<string> {
  const folded = ` ${text.normalize("NFC").toLocaleLowerCase().replace(/\s+/g, " ").trim()} `;
  const grams = new Set<string>();
  for (let i = 0; i + 3 <= folded.length; i++) grams.add(folded.slice(i, i + 3));
  return grams;
}
export function similarity(a: string, b: string): number {
  const x = trigrams(a), y = trigrams(b);
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const g of x) if (y.has(g)) shared++;
  return shared / (x.size + y.size - shared);
}

const inputs = (s: Scenario) => s.turns.map(t => stableJson(t.input)).join("\n");
const tested = (s: Scenario) => stableJson([s.setup, s.turns.map(t => [t.replay ?? null, t.checks.map(c => [c.path, c.op, c.value ?? null]), t.criteria.map(c => [c.polarity, c.statement])])]);

export type NearDuplicate = { a: string; b: string; similarity: number };
export function nearDuplicates(scenarios: readonly Scenario[], threshold = NEAR_DUPLICATE_THRESHOLD): NearDuplicate[] {
  const found: NearDuplicate[] = [];
  for (let i = 0; i < scenarios.length; i++) for (let j = i + 1; j < scenarios.length; j++) {
    const [a, b] = [scenarios[i], scenarios[j]];
    if (a.subsystem !== b.subsystem || a.turns.length !== b.turns.length || tested(a) !== tested(b)) continue;
    const score = similarity(inputs(a), inputs(b));
    if (score >= threshold) found.push({ a: a.id, b: b.id, similarity: Number(score.toFixed(3)) });
  }
  return found.sort((x, y) => y.similarity - x.similarity);
}
