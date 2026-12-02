import { describe, expect, it, vi } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { readSemanticReview, semanticReviewSchema } from "./workflow-semantics";

// The shared test setup replaces this module; the contract is tested on the real one.
vi.unmock("@/lib/capabilities/workflow-semantics");

const sources = new Map([["request", "Kur vjen nje porosi, dergo email klientit"], ["node:n1", "{\"label\":\"Dergo email\"}"]]);
const behaviors = [{ description: "Dergo email pas porosise" }, { description: "Shto hapin e konfirmimit" }];
const behavior = (index: number, scope = "runtime", quote = "Dergo email") => ({ index, scope, quote });
const evidence = (over: Record<string, unknown> = {}) => ({ scope: "runtime", sourceId: "request", quote: "dergo email", capabilityKey: "email.send", ...over });
const base = { behaviors: [behavior(0), behavior(1, "authoring", "konfirmimit")], evidence: [evidence(), evidence({ sourceId: "node:n1", quote: "Dergo email", capabilityKey: "email.send" })] };
const cases: unknown[] = [null, undefined, "x", [], {}, base, { ...base, more: 1 }, { behaviors: base.behaviors }, { evidence: base.evidence }];
for (const list of [[], [behavior(0)], [behavior(1, "authoring", "konfirmimit"), behavior(0)], [behavior(0), behavior(0)], [behavior(0), behavior(2)], [behavior(0), behavior(-1)],
  [behavior(0), behavior(1, "other", "konfirmimit")], [behavior(0), behavior(1, "runtime", "Dergo email")], [behavior(0), behavior(1, "runtime", " ")], [behavior(0), null], [behavior(0), { ...behavior(1, "runtime", "konfirmimit"), more: 1 }], [behavior(0), behavior(1, "runtime", "konfirmimit"), behavior(1)]])
  cases.push({ ...base, behaviors: list });
for (const over of [{}, { scope: "authoring" }, { scope: "authoring", sourceId: "node:n1", quote: "Dergo email" }, { scope: "other" }, { sourceId: "node:n9" }, { quote: "" }, { quote: "  " }, { quote: "fshi" },
  { quote: "x".repeat(2001) }, { capabilityKey: "Email" }, { capabilityKey: "" }, { capabilityKey: "a".repeat(82) }, { capabilityKey: null }, { more: 1 }]) cases.push({ ...base, evidence: [evidence(over)] });
cases.push({ ...base, evidence: Array.from({ length: 64 }, () => evidence()) }, { ...base, evidence: Array.from({ length: 65 }, () => evidence()) }, { ...base, evidence: [null] }, { ...base, evidence: "x" });
describe("workflow semantic review contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(semanticReviewSchema)).toMatchSnapshot(); });
  it("accepts, refuses and keeps each case as when it replaced the hand-written check", () => {
    // A refusal reads as invalid_*: that is how the caller tells the owner the answer did not validate.
    expect(readings(cases.map(v => [label(v), v]), value => readSemanticReview(value, { sources, behaviors }), error => error.message)).toMatchSnapshot();
  });
  it("refuses only with invalid_* errors", () => {
    for (const value of cases) {
      try { readSemanticReview(structuredClone(value), { sources, behaviors }); } catch (error) { expect((error as Error).message).toMatch(/^invalid_/); }
    }
  });
});
