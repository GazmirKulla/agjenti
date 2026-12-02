import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import type { FormKind } from "./form-prefill";
import { checkSuggestion, suggestionSchema } from "./reply-suggestion";

const customerMessages = ["Pershendetje, dua te porosis nje bluze", "Sa kushton dergesa ne Vlore?"];
const input = { allowed: ["order", "customer"] as FormKind[], customerMessages };
const action = { kind: "order", reason: "Klienti do të porosisë", evidence: "dua te porosis" };
const gap = { question: "Sa kushton dërgesa në Vlorë?", evidence: "Sa kushton dergesa ne Vlore?" };
const base = { reply: "Po, e kemi.", action, unanswered: gap };
const cases: unknown[] = [base, null, undefined, "x", [base], {}, { ...base, more: 1 }];
for (const reply of ["", "  Po  ", "x".repeat(4000), "x".repeat(4001), null, 5]) cases.push({ ...base, reply });
for (const kind of ["order", "booking", "customer", "other", null]) cases.push({ ...base, action: { ...action, kind } });
for (const reason of ["", "  ", " arsye ", "x".repeat(400), "x".repeat(401), null]) cases.push({ ...base, action: { ...action, reason } });
for (const evidence of ["", "DUA  TE POROSIS", "nuk e tha", "x".repeat(401), null]) cases.push({ ...base, action: { ...action, evidence } });
for (const value of [null, [], [action], "order", { ...action, more: 1 }]) cases.push({ ...base, action: value });
for (const question of ["", "  ", " pyetje ", "x".repeat(500), "x".repeat(501), null]) cases.push({ ...base, unanswered: { ...gap, question } });
for (const evidence of ["", "vlore", "falas", null]) cases.push({ ...base, unanswered: { ...gap, evidence } });
for (const value of [null, [], "x", { ...gap, more: 1 }]) cases.push({ ...base, unanswered: value });

describe("reply suggestion contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(suggestionSchema)).toMatchSnapshot();
  });
  it("keeps and drops each part as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => checkSuggestion(value, input))).toMatchSnapshot();
  });
});
