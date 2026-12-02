import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { readSelection, selectionModelSchema, type SemanticCandidate } from "./selection-contract";

/** Verbatim copy of the schema selection.ts sent before the Zod contract. Remove it, with the check below and
 * this comparison, once the contract has run live. */
const legacySchema = { type: "object", additionalProperties: false, required: ["matches"], properties: {
  matches: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "score", "evidence"], properties: {
    index: { type: "integer" }, score: { type: "number" }, evidence: { type: "string" },
  } } },
} };
function quoted(evidence: string, message: string, candidate: SemanticCandidate) {
  const known = (text: string) => message.includes(text) || candidate.title.includes(text) || (candidate.body ?? "").includes(text);
  if (known(evidence)) return true;
  const fragments = evidence.split(/…|\.\.\.|\n/).map(fragment => fragment.trim()).filter(Boolean);
  return fragments.length > 1 && fragments.every(known);
}
/** Verbatim copy of selection.ts's check before the Zod contract, returning the batch's matches. */
function legacyCheck(raw: any, batch: SemanticCandidate[], message: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!raw || Object.keys(raw).length !== 1 || !Array.isArray(raw.matches) || raw.matches.length > batch.length) throw new Error("x");
  const seen = new Set<number>();
  const matches = [];
  for (const match of raw.matches) {
    if (!match || Object.keys(match).length !== 3 || !Number.isInteger(match.index) || match.index < 0 || match.index >= batch.length || seen.has(match.index)
      || typeof match.score !== "number" || !Number.isFinite(match.score) || match.score < 0 || match.score > 1
      || typeof match.evidence !== "string" || !match.evidence.trim() || !quoted(match.evidence, message, batch[match.index])) throw new Error("x");
    seen.add(match.index);
    matches.push({ index: match.index, score: match.score, evidence: match.evidence });
  }
  return matches;
}

const batch: SemanticCandidate[] = [
  { title: "Paketa Parashkollore", body: "Aktivitete për moshat 3–5 vjeç.\nPDF me 120 faqe." },
  { title: "Kafshe dhe Natyra" },
  { title: "Libri i Shkronjave", body: "Alfabeti shqip" },
];
const message = "Dua dicka per femije 4 vjec, ndoshta paketen parashkollore";

function cases(): [string, unknown][] {
  const good = { index: 0, score: 0.9, evidence: "Paketa Parashkollore" };
  const out: [string, unknown][] = [["none", { matches: [] }], ["one", { matches: [good] }],
    ["from message", { matches: [{ ...good, evidence: "femije 4 vjec" }] }],
    ["fragments", { matches: [{ ...good, evidence: "Paketa Parashkollore … PDF me 120 faqe." }] }],
    ["fragments by line", { matches: [{ ...good, evidence: "Paketa Parashkollore\nAktivitete për moshat 3–5 vjeç." }] }],
    ["one fragment invented", { matches: [{ ...good, evidence: "Paketa Parashkollore … falas" }] }],
    ["single fragment with ellipsis", { matches: [{ ...good, evidence: "Shkronjave..." }] }],
    ["quote of another candidate", { matches: [{ ...good, evidence: "Kafshe dhe Natyra" }] }],
    ["three", { matches: [good, { index: 1, score: 0.2, evidence: "Kafshe" }, { index: 2, score: 0, evidence: "Alfabeti" }] }],
    ["four", { matches: [good, { index: 1, score: 0.2, evidence: "Kafshe" }, { index: 2, score: 1, evidence: "Alfabeti" }, { index: 0, score: 1, evidence: "Paketa" }] }],
    ["repeated index", { matches: [good, { ...good, score: 0.1 }] }],
    ["null", null], ["array", [good]], ["string", "abc"], ["extra key", { matches: [], more: 1 }], ["no matches", {}],
    ["matches null", { matches: null }], ["matches object", { matches: {} }], ["match null", { matches: [null] }],
    ["match extra", { matches: [{ ...good, more: 1 }] }], ["match missing", { matches: [{ index: 0, score: 1 }] }]];
  for (const index of [-1, 0, 2, 3, 1.5, "0", null, Number.MAX_SAFE_INTEGER + 2]) out.push([`index=${String(index)}`, { matches: [{ ...good, index, evidence: "femije" }] }]);
  for (const score of [-0.1, 0, 0.5, 1, 1.01, "1", null, Infinity, NaN]) out.push([`score=${String(score)}`, { matches: [{ ...good, score }] }]);
  for (const evidence of ["", "  ", "x", 5, null, "Paketa"]) out.push([`evidence=${String(evidence)}`, { matches: [{ ...good, evidence }] }]);
  return out;
}
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch { return { ok: false }; } };

describe("selection contract (Zod) against the hand-written schema and check it replaces", () => {
  it("gives the model the same schema", () => {
    expect(canonical(selectionModelSchema())).toEqual(canonical(legacySchema));
    expect(propertyOrder(selectionModelSchema())).toEqual(propertyOrder(legacySchema));
  });
  it.each(cases())("accepts, refuses and keeps exactly like before: %s", (_label, value) => {
    expect(outcome(() => readSelection(structuredClone(value), batch, message))).toEqual(outcome(() => legacyCheck(structuredClone(value), batch, message)));
  });
  it("names the field that failed", () => {
    expect(() => readSelection({ matches: [{ index: 1, score: 0.5, evidence: "falas" }] }, batch, message)).toThrow(expect.objectContaining({ path: "matches.0.evidence" }));
  });
});
