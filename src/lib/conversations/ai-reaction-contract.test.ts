import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { acceptReaction, reactionContract } from "./ai-reaction-decision";

// Verbatim copies of the schema and check before the Zod contract. Remove them once the contract has run live.
const legacySchema = (supported: string[]) => ({
  type: "object", additionalProperties: false,
  required: ["classification", "unresolvedWork", "emoji", "confidence", "evidence"],
  properties: {
    classification: { type: "string", enum: ["positive_closure", "ongoing", "unresolved", "negative", "ambiguous"] },
    unresolvedWork: { type: "boolean" }, emoji: { type: ["string", "null"], enum: [...supported, null] },
    confidence: { type: "number" }, evidence: { type: "string" },
  },
});
function legacyCheck(value: any, supported: string[], text: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!value || value.classification !== "positive_closure" || value.unresolvedWork !== false
    || typeof value.confidence !== "number" || value.confidence < .95 || value.confidence > 1
    || !supported.some(emoji => emoji === value.emoji)
    || typeof value.evidence !== "string" || !value.evidence.trim() || !text.includes(value.evidence)) return null;
  return value.emoji;
}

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

describe("reaction decision contract (Zod) against the hand-written schema and check it replaces", () => {
  it.each([[["❤️"]], [supported]])("gives the model the same schema for %j", list => {
    expect(canonical(modelJsonSchema(reactionContract(list)))).toEqual(canonical(legacySchema(list)));
    expect(propertyOrder(modelJsonSchema(reactionContract(list)))).toEqual(propertyOrder(legacySchema(list)));
  });
  it.each(cases.map(value => [JSON.stringify(value) ?? "undefined", value]))("decides %s like before", (_label, value) => {
    expect(acceptReaction(structuredClone(value), supported, text)).toEqual(legacyCheck(structuredClone(value), supported, text));
  });
});
