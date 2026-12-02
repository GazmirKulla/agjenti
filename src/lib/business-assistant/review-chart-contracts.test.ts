import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { readReview, reviewSchema } from "./configuration-review";
import { chartSchema, readChartRequest } from "./report-chart";

// Verbatim copies of the schemas and checks before the Zod contracts. Remove them once the contracts have run live.
const legacyReviewSchema = {type: "object", additionalProperties: false, required: ["steps", "question", "remainingQuestion"], properties: {
  question: {type: "string"}, remainingQuestion: {type:"string"}, steps: {type: "array", maxItems: 16, items: {type: "object", additionalProperties: false, required: ["step", "withinRequest", "factsGrounded", "quote"], properties: {
    step: {type: "integer"}, withinRequest: {type: "boolean"}, factsGrounded: {type: "boolean"}, quote: {type: "string"},
  }}},
}};
function legacyReview(value: any, stepCount: number) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!value || !Array.isArray(value.steps) || value.steps.length !== stepCount || typeof value.question !== "string" || typeof value.remainingQuestion !== "string" || value.remainingQuestion.length > 1000) throw new Error("x");
  const seen = new Set<number>();
  for (const item of value.steps) {
    if (!item || !Number.isInteger(item.step) || item.step < 0 || item.step >= stepCount || seen.has(item.step) ||
      typeof item.quote !== "string" || typeof item.withinRequest !== "boolean" || typeof item.factsGrounded !== "boolean")
      throw new Error("x");
    seen.add(item.step);
  }
  return { question: value.question, remainingQuestion: value.remainingQuestion,
    steps: value.steps.map((s: Record<string, unknown>) => ({ step: s.step, withinRequest: s.withinRequest, factsGrounded: s.factsGrounded, quote: s.quote })) };
}
const legacyChartSchema = {
  type: "object", additionalProperties: false, required: ["range", "kind", "evidence"], properties: {
    range: { type: ["integer", "null"], enum: [7, 30, 90, null] },
    kind: { type: ["string", "null"], enum: ["line", "bar", null] }, evidence: { type: ["string", "null"] },
  },
};
function legacyChart(v: any, text: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!v || Object.keys(v).length !== 3 || ![7, 30, 90].includes(v.range) || !["line", "bar"].includes(v.kind)
    || typeof v.evidence !== "string" || !v.evidence.trim() || !text.includes(v.evidence)) return null;
  return { range: v.range, kind: v.kind };
}
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch { return { ok: false }; } };
const label = (value: unknown) => JSON.stringify(value)?.slice(0, 140) ?? "undefined";
const shapes: unknown[] = [null, undefined, "x", 3, [], {}];

describe("configuration review contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(reviewSchema)).toEqual(canonical(legacyReviewSchema));
    expect(propertyOrder(reviewSchema)).toEqual(propertyOrder(legacyReviewSchema));
  });
  const entry = (step: number) => ({ step, withinRequest: true, factsGrounded: true, quote: "Ndrysho orarin" });
  const base = { question: "", remainingQuestion: "", steps: [entry(0), entry(1)] };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }];
  for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
  for (const steps of [[], [entry(0)], [entry(1), entry(0)], [entry(0), entry(0)], [entry(0), entry(2)], [entry(0), entry(-1)], [entry(0), { ...entry(1), step: 1.5 }],
    [entry(0), null], [entry(0), { ...entry(1), quote: null }], [entry(0), { ...entry(1), withinRequest: "true" }], [entry(0), { ...entry(1), factsGrounded: null }],
    [entry(0), { ...entry(1), more: 1 }], [entry(0), entry(1), entry(2)], "x", null]) cases.push({ ...base, steps });
  for (const question of ["", "Cilin orar?", null, 3]) cases.push({ ...base, question });
  for (const remainingQuestion of ["", "x".repeat(1000), "x".repeat(1001), null]) cases.push({ ...base, remainingQuestion });
  it.each(cases.map(v => [label(v), v]))("accepts and refuses %s like before", (_l, value) => {
    expect(outcome(() => readReview(structuredClone(value), 2))).toEqual(outcome(() => legacyReview(structuredClone(value), 2)));
  });
  it("accepts more than 16 steps when the request has them, as before: the limit is only asked of the model", () => {
    const many = Array.from({ length: 17 }, (_, i) => entry(i));
    expect(outcome(() => readReview({ ...base, steps: many }, 17))).toEqual(outcome(() => legacyReview({ ...base, steps: many }, 17)));
  });
});

describe("report chart request contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(chartSchema)).toEqual(canonical(legacyChartSchema));
    expect(propertyOrder(chartSchema)).toEqual(propertyOrder(legacyChartSchema));
  });
  const text = "Me trego grafikun e porosive per 30 ditet e fundit";
  const cases: unknown[] = [...shapes, { range: 30, kind: "line", evidence: "30 ditet", more: 1 }, { range: 30, kind: "line" }];
  for (const range of [7, 30, 90, 14, "30", null]) for (const kind of ["line", "bar", "pie", null])
    for (const evidence of ["30 ditet", "", " ", "javen", null]) cases.push({ range, kind, evidence });
  it.each(cases.map(v => [label(v), v]))("reads %s like before", (_l, value) => {
    expect(readChartRequest(structuredClone(value), text)).toEqual(legacyChart(structuredClone(value), text));
  });
});
