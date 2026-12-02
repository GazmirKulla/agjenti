import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import type { FormKind } from "./form-prefill";
import { checkSuggestion, quotedByCustomer, suggestionSchema } from "./reply-suggestion";

// Verbatim copies of the schema and check before the Zod contract. Remove them once the contract has run live.
const legacySchema = {
  type: "object", additionalProperties: false, required: ["reply", "action", "unanswered"],
  properties: {
    reply: { type: "string" },
    action: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["kind", "reason", "evidence"],
      properties: { kind: { type: "string", enum: ["order", "booking", "customer"] }, reason: { type: "string" }, evidence: { type: "string" } } }] },
    unanswered: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["question", "evidence"],
      properties: { question: { type: "string" }, evidence: { type: "string" } } }] },
  },
};
function legacyCheck(raw: unknown, input: { allowed: FormKind[]; customerMessages: string[] }) {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const reply = typeof value.reply === "string" && value.reply.length <= 4000 ? value.reply.trim() : "";
  const rawAction = value.action && typeof value.action === "object" && !Array.isArray(value.action) ? value.action as Record<string, unknown> : null;
  const action = rawAction && input.allowed.includes(rawAction.kind as FormKind)
    && typeof rawAction.reason === "string" && rawAction.reason.trim() && rawAction.reason.length <= 400
    && typeof rawAction.evidence === "string" && rawAction.evidence.length <= 400 && quotedByCustomer(rawAction.evidence, input.customerMessages)
    ? { kind: rawAction.kind as FormKind, reason: rawAction.reason.trim(), evidence: rawAction.evidence.trim() } : null;
  const rawGap = value.unanswered && typeof value.unanswered === "object" && !Array.isArray(value.unanswered) ? value.unanswered as Record<string, unknown> : null;
  const unanswered = rawGap && typeof rawGap.question === "string" && rawGap.question.trim() && rawGap.question.length <= 500
    && typeof rawGap.evidence === "string" && rawGap.evidence.length <= 2000 && quotedByCustomer(rawGap.evidence, input.customerMessages)
    ? { question: rawGap.question.trim(), evidence: rawGap.evidence.trim() } : null;
  return { reply, action, unanswered };
}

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

describe("reply suggestion contract (Zod) against the hand-written schema and check it replaces", () => {
  it("gives the model the same schema", () => {
    expect(canonical(suggestionSchema)).toEqual(canonical(legacySchema));
    expect(propertyOrder(suggestionSchema)).toEqual(propertyOrder(legacySchema));
  });
  it.each(cases.map(value => [JSON.stringify(value)?.slice(0, 120) ?? "undefined", value]))("keeps and drops %s like before", (_label, value) => {
    expect(checkSuggestion(structuredClone(value), input)).toEqual(legacyCheck(structuredClone(value), input));
  });
});
