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
