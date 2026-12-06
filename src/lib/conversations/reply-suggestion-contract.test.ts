import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import type { FormKind } from "./form-prefill";
import { actionSchema, checkAction } from "./reply-suggestion";

const customerMessages = ["Pershendetje, dua te porosis nje bluze", "Sa kushton dergesa ne Vlore?"];
const input = { allowed: ["order", "customer"] as FormKind[], customerMessages };
const action = { kind: "order", reason: "Klienti do të porosisë", evidence: "dua te porosis" };
const base = { action };
const cases: unknown[] = [base, null, undefined, "x", [base], {}, { ...base, more: 1 }];
for (const kind of ["order", "booking", "customer", "other", null]) cases.push({ action: { ...action, kind } });
for (const reason of ["", "  ", " arsye ", "x".repeat(400), "x".repeat(401), null]) cases.push({ action: { ...action, reason } });
for (const evidence of ["", "DUA  TE POROSIS", "nuk e tha", "x".repeat(401), null]) cases.push({ action: { ...action, evidence } });
for (const value of [null, [], [action], "order", { ...action, more: 1 }]) cases.push({ action: value });

describe("suggested action contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(actionSchema)).toMatchSnapshot();
  });
  it("keeps an allowed action quoted from the customer and drops anything else", () => {
    expect(readings(cases.map(v => [label(v), v]), value => checkAction(value, input))).toMatchSnapshot();
  });
});
