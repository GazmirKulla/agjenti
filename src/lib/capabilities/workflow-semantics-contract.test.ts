import { describe, expect, it, vi } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { readSemanticReview, semanticReviewSchema } from "./workflow-semantics";

// The shared test setup replaces this module; the contract is tested on the real one.
vi.unmock("@/lib/capabilities/workflow-semantics");

// Verbatim copies of the schema and check before the Zod contract. Remove them once the contract has run live.
const legacySchema = {
  type: "object", additionalProperties: false, required: ["evidence", "behaviors"], properties: { behaviors: { type: "array", maxItems: 16, items: {
    type: "object", additionalProperties: false, required: ["index", "scope", "quote"], properties: {
      index: { type: "integer" }, scope: { type: "string", enum: ["authoring", "runtime"] }, quote: { type: "string" },
    },
  } }, evidence: { type: "array", maxItems: 64, items: {
    type: "object", additionalProperties: false, required: ["sourceId", "quote", "capabilityKey", "scope"], properties: {
      scope: { type: "string", enum: ["authoring", "runtime"] }, sourceId: { type: "string" }, quote: { type: "string" }, capabilityKey: { type: "string" },
    },
  } } },
};
function legacyCheck(value: any, sources: Map<string, string>, behaviors: { description: string }[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!value || !Array.isArray(value.evidence) || value.evidence.length > 64) throw new Error("invalid_workflow_semantic_review");
  if (!Array.isArray(value.behaviors) || value.behaviors.length !== behaviors.length) throw new Error("invalid_behavior_scopes");
  const authoringBehaviorIndexes: number[] = [], seen = new Set<number>();
  for (const item of value.behaviors) {
    if (!item || !Number.isInteger(item.index) || item.index < 0 || item.index >= behaviors.length || seen.has(item.index)
      || !["authoring", "runtime"].includes(item.scope) || typeof item.quote !== "string" || !item.quote.trim() || !behaviors[item.index].description.includes(item.quote)) throw new Error("invalid_behavior_scope_evidence");
    seen.add(item.index);
    if (item.scope === "authoring") authoringBehaviorIndexes.push(item.index);
  }
  for (const item of value.evidence) {
    if (!item || !["runtime", "authoring"].includes(item.scope) || item.scope === "authoring" && item.sourceId !== "request" || typeof item.sourceId !== "string" || typeof item.quote !== "string" || !item.quote.trim() || item.quote.length > 2000 || typeof item.capabilityKey !== "string" || !/^[a-z][a-z0-9_.]{0,80}$/.test(item.capabilityKey) || !sources.get(item.sourceId)?.includes(item.quote))
      throw new Error("invalid_workflow_semantic_evidence");
  }
  return { authoringBehaviorIndexes, capabilityKeys: [...new Set<string>(value.evidence.filter((item: { scope: string }) => item.scope === "runtime").map((item: { capabilityKey: string }) => item.capabilityKey))],
    evidence: value.evidence.map((e: Record<string, unknown>) => ({ scope: e.scope, sourceId: e.sourceId, quote: e.quote, capabilityKey: e.capabilityKey })) };
}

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
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch (error) { return { ok: false, invalid: (error as Error).message.startsWith("invalid_") }; } };

describe("workflow semantic review contract (Zod) against the hand-written schema and check it replaces", () => {
  it("gives the model the same schema", () => {
    expect(canonical(semanticReviewSchema)).toEqual(canonical(legacySchema));
    expect(propertyOrder(semanticReviewSchema)).toEqual(propertyOrder(legacySchema));
  });
  it.each(cases.map(v => [JSON.stringify(v)?.slice(0, 140) ?? "undefined", v]))("accepts, refuses and keeps %s like before", (_l, value) => {
    // A refusal must still read as invalid_*: that is how the caller tells the owner the answer did not validate.
    expect(outcome(() => readSemanticReview(structuredClone(value), { sources, behaviors }))).toEqual(outcome(() => legacyCheck(structuredClone(value), sources, behaviors)));
  });
});
