/**
 * Deterministic acceptance checks for analytical answers (docs/research/business-assistant-analytical-completeness-plan.md
 * §4). Test-only: formats (digits, markers), never meaning, so they hold in any language. What they cannot check (that
 * a sentence says what its evidence says, that facts and hypotheses are told apart in words) is left to human review.
 */

/** Digit groups as written (1 234,5 · 1.234 · 46), separators removed; reference numbers [n] and markers [c1]/[q1] left out. */
export function numbersIn(text: string): string[] {
  const plain = text.replace(/\s?\[(?:[cq])?\d{1,3}\]/g, " ");
  return [...plain.matchAll(/\d+(?:[\u00a0\u202f ,.]\d{3})*(?:[.,]\d+)?/g)].map(m => m[0].replace(/[^\d]/g, ""));
}

/**
 * Numbers the model wrote that no evidence it was given contains. `evidence`: the model's last input, serialized (reader
 * results, offer labels, the request). `proposed`: numbers the answer puts forward as its own (targets, priorities,
 * days of a plan), declared by the fixture, so a proposed target is never mistaken for an observed value or the reverse.
 */
export function ungroundedNumbers(authored: string, evidence: string, proposed: readonly (string | number)[] = []) {
  const known = new Set([...numbersIn(evidence), ...evidence.match(/\d+/g) ?? [], ...proposed.map(String)]);
  return numbersIn(authored).filter(n => !known.has(n));
}

/** Markers a text references, as written by the model (before the server numbers them). */
export const markersIn = (text: string) => [...text.matchAll(/\[([cq]\d{1,3})\]/g)].map(m => m[1]);

/**
 * What a written plan leaves out, by the fixture's own line format (test-only: the scripted answer writes "<day> …
 * <priority> … [n] … <outcome> …"; a real answer has no fixed format, so this checks the deliverable of a fixture, never
 * the meaning of a model's text). Each day needs its line, a priority, a resolved reference [n] and an outcome.
 */
export function planGaps(text: string, days: number, words: { day: (d: number) => string; priority: string; outcome: string }) {
  const lines = text.split("\n");
  return Array.from({ length: days }, (_, i) => i + 1).flatMap(d => {
    const line = lines.find(l => l.startsWith(words.day(d)));
    if (!line) return [`day_${d}`];
    return [!line.includes(words.priority) && `priority_${d}`, !/\[\d{1,3}\]/.test(line) && `evidence_${d}`, !line.includes(words.outcome) && `outcome_${d}`]
      .filter((gap): gap is string => !!gap);
  });
}

/** Internal metric keys (catalog keys) written in owner-facing text: they should be named by their labels. */
export const rawMetricKeys = (text: string, keys: readonly string[]) => keys.filter(key => text.includes(key));
