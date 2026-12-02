import { describe, expect, it } from "vitest";
import { readings, schemaText } from "@/lib/ai/model-schema.testing";
import { readSelection, selectionModelSchema, type SemanticCandidate } from "./selection-contract";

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
describe("selection contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(selectionModelSchema())).toMatchSnapshot();
  });
  it("accepts, refuses and keeps as when it replaced the hand-written check", () => {
    expect(readings(cases(), value => readSelection(value, batch, message))).toMatchSnapshot();
  });
  it("names the field that failed", () => {
    expect(() => readSelection({ matches: [{ index: 1, score: 0.5, evidence: "falas" }] }, batch, message)).toThrow(expect.objectContaining({ path: "matches.0.evidence" }));
  });
});
