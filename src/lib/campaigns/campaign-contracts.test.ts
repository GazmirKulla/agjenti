import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { draftsSchema, readDrafts } from "./draft";
import { preferenceSchema, validatePreference, type PreferenceDecision } from "./preference";

// Verbatim copies of the schemas and checks before the Zod contracts. Remove them once the contracts have run live.
const legacyPreferenceSchema = { type: "object", additionalProperties: false,
  required: ["messageId", "conversationId", "decision", "evidence", "referenceMessageId", "hasOtherRequest"], properties: {
    hasOtherRequest: { type: "boolean" }, messageId: { type: "string" }, conversationId: { type: "string" }, decision: { type: "string", enum: ["subscribe", "unsubscribe", "unchanged", "ambiguous"] }, evidence: { type: ["string", "null"] }, referenceMessageId: { type: ["string", "null"] },
  } };
type Message = { id: string; body: string | null; direction: string; source: string };
function legacyPreference(raw: unknown, message: Message, conversationId: string, history: Message[]): PreferenceDecision {
  const v = raw as PreferenceDecision;
  if (!v || typeof v.hasOtherRequest !== "boolean" || v.messageId !== message.id || v.conversationId !== conversationId || !["subscribe", "unsubscribe", "unchanged", "ambiguous"].some(x => x === v.decision)) throw new Error("invalid_preference");
  if (v.referenceMessageId !== null && !history.some(m => m.id === v.referenceMessageId && m.direction === "outbound")) throw new Error("invalid_reference");
  if (v.decision === "subscribe" || v.decision === "unsubscribe") {
    if (typeof v.evidence !== "string" || !v.evidence.trim() || (message.body ?? "").indexOf(v.evidence) < 0) throw new Error("invalid_evidence");
  } else if (v.evidence !== null) throw new Error("invalid_evidence");
  return v;
}
const legacyDraftsSchema = { type: "object", additionalProperties: false, required: ["variants"], properties: { variants: { type: "array", minItems: 3, maxItems: 3, items: { type: "string" } } } };
function legacyDrafts(parsed: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!Array.isArray(parsed.variants) || parsed.variants.length !== 3 || parsed.variants.some((v: unknown) => typeof v !== "string" || !v.trim() || v.length > 700)) throw new Error("draft_unavailable");
  return parsed.variants as string[];
}

/** What a caller uses of the decision; the old check also handed back any extra keys, which no caller reads. */
const used = (d: PreferenceDecision) => ({ decision: d.decision, evidence: d.evidence, referenceMessageId: d.referenceMessageId, hasOtherRequest: d.hasOtherRequest, messageId: d.messageId, conversationId: d.conversationId });
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch { return { ok: false }; } };

describe("marketing preference contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(preferenceSchema)).toEqual(canonical(legacyPreferenceSchema));
    expect(propertyOrder(preferenceSchema)).toEqual(propertyOrder(legacyPreferenceSchema));
  });
  const message: Message = { id: "m2", body: "Mos me dergoni me oferta ju lutem", direction: "inbound", source: "customer" };
  const history: Message[] = [{ id: "m1", body: "Oferta e javes", direction: "outbound", source: "agent" }, { id: "m0", body: "Pershendetje", direction: "inbound", source: "customer" }];
  const base = { hasOtherRequest: false, messageId: "m2", conversationId: "c1", decision: "unsubscribe", evidence: "Mos me dergoni me oferta", referenceMessageId: "m1" };
  const cases: unknown[] = [base, null, undefined, "x", [], {}, { ...base, more: 1 }];
  for (const hasOtherRequest of [true, false, "false", null]) cases.push({ ...base, hasOtherRequest });
  for (const messageId of ["m2", "m1", "", null]) cases.push({ ...base, messageId });
  for (const conversationId of ["c1", "c2", null]) cases.push({ ...base, conversationId });
  for (const decision of ["subscribe", "unsubscribe", "unchanged", "ambiguous", "other", null])
    for (const evidence of ["Mos me dergoni me oferta", "", "  ", "nuk e tha", null, 4]) cases.push({ ...base, decision, evidence });
  for (const referenceMessageId of ["m1", "m0", "m9", "", null]) cases.push({ ...base, referenceMessageId });
  for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
  it.each(cases.map(value => [JSON.stringify(value) ?? "undefined", value]))("accepts and refuses %s like before", (_label, value) => {
    expect(outcome(() => used(validatePreference(structuredClone(value), message, "c1", history))))
      .toEqual(outcome(() => used(legacyPreference(structuredClone(value), message, "c1", history))));
  });
});

describe("campaign drafts contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(draftsSchema)).toEqual(canonical(legacyDraftsSchema));
  });
  const three = ["Oferta 1", "Oferta 2", "Oferta 3"];
  const cases: unknown[] = [{ variants: three }, { variants: three, more: 1 }, {}, { variants: null }, { variants: three.slice(0, 2) }, { variants: [...three, "4"] },
    { variants: ["", "a", "b"] }, { variants: [" ", "a", "b"] }, { variants: ["x".repeat(700), "a", "b"] }, { variants: ["x".repeat(701), "a", "b"] }, { variants: [1, "a", "b"] }, "x", []];
  it.each(cases.map(value => [JSON.stringify(value), value]))("accepts and refuses %s like before", (_label, value) => {
    expect(outcome(() => readDrafts(structuredClone(value)))).toEqual(outcome(() => legacyDrafts(structuredClone(value))));
  });
  it("refuses a missing reply with draft_unavailable, where the old check failed with a TypeError", () => {
    expect(() => legacyDrafts(null)).toThrow(TypeError);
    expect(() => readDrafts(null)).toThrow("draft_unavailable");
  });
});
