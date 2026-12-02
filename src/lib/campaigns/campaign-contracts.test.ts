import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { draftsSchema, readDrafts } from "./draft";
import { preferenceSchema, validatePreference, type PreferenceDecision } from "./preference";

type Message = { id: string; body: string | null; direction: string; source: string };

/** What a caller uses of the decision. */
const used = (d: PreferenceDecision) => ({ decision: d.decision, evidence: d.evidence, referenceMessageId: d.referenceMessageId, hasOtherRequest: d.hasOtherRequest, messageId: d.messageId, conversationId: d.conversationId });

describe("marketing preference contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(preferenceSchema)).toMatchSnapshot(); });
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
  it("accepts and refuses each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => used(validatePreference(value, message, "c1", history)))).toMatchSnapshot();
  });
});

describe("campaign drafts contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(draftsSchema)).toMatchSnapshot(); });
  const three = ["Oferta 1", "Oferta 2", "Oferta 3"];
  const cases: unknown[] = [{ variants: three }, { variants: three, more: 1 }, {}, { variants: null }, { variants: three.slice(0, 2) }, { variants: [...three, "4"] },
    { variants: ["", "a", "b"] }, { variants: [" ", "a", "b"] }, { variants: ["x".repeat(700), "a", "b"] }, { variants: ["x".repeat(701), "a", "b"] }, { variants: [1, "a", "b"] }, "x", []];
  it("accepts and refuses each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), readDrafts)).toMatchSnapshot();
  });
  it("refuses a missing reply with draft_unavailable", () => {
    expect(() => readDrafts(null)).toThrow("draft_unavailable");
  });
});
