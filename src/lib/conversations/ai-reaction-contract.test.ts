import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { acceptReaction, reactionContract } from "./ai-reaction-decision";

const supported = ["❤️", "👍"];
const text = "Faleminderit shume, gjithcka ne rregull!";
const base = { classification: "positive_closure", unresolvedWork: false, emoji: "❤️", confidence: 0.97, evidence: "Faleminderit shume" };
const cases: unknown[] = [base, null, undefined, "x", [], {}, { ...base, more: 1 }];
for (const classification of ["positive_closure", "ongoing", "unresolved", "negative", "ambiguous", "other", null]) cases.push({ ...base, classification });
for (const unresolvedWork of [false, true, "false", null, 0]) cases.push({ ...base, unresolvedWork });
for (const emoji of ["❤️", "👍", "😂", null, "", 1]) cases.push({ ...base, emoji });
for (const confidence of [0.94, 0.95, 1, 1.01, "1", null, -1]) cases.push({ ...base, confidence });
for (const evidence of ["", "  ", "Faleminderit", "faleminderit", "nuk eshte", null, 3]) cases.push({ ...base, evidence });
for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));

describe("reaction decision contract (Zod)", () => {
  it.each([[["❤️"]], [supported]])("gives the model the schema it was proven with for %j", list => {
    expect(schemaText(modelJsonSchema(reactionContract(list)))).toMatchSnapshot();
  });
  it("decides each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => acceptReaction(value, supported, text))).toMatchSnapshot();
  });
});
