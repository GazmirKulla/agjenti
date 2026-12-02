import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { readReview, reviewSchema } from "./configuration-review";
import { chartSchema, readChartRequest } from "./report-chart";

const shapes: unknown[] = [null, undefined, "x", 3, [], {}];

describe("configuration review contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(reviewSchema)).toMatchSnapshot(); });
  const entry = (step: number) => ({ step, withinRequest: true, factsGrounded: true, quote: "Ndrysho orarin" });
  const base = { question: "", remainingQuestion: "", steps: [entry(0), entry(1)] };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }];
  for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
  for (const steps of [[], [entry(0)], [entry(1), entry(0)], [entry(0), entry(0)], [entry(0), entry(2)], [entry(0), entry(-1)], [entry(0), { ...entry(1), step: 1.5 }],
    [entry(0), null], [entry(0), { ...entry(1), quote: null }], [entry(0), { ...entry(1), withinRequest: "true" }], [entry(0), { ...entry(1), factsGrounded: null }],
    [entry(0), { ...entry(1), more: 1 }], [entry(0), entry(1), entry(2)], "x", null]) cases.push({ ...base, steps });
  for (const question of ["", "Cilin orar?", null, 3]) cases.push({ ...base, question });
  for (const remainingQuestion of ["", "x".repeat(1000), "x".repeat(1001), null]) cases.push({ ...base, remainingQuestion });
  it("accepts and refuses each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => readReview(value, 2))).toMatchSnapshot();
  });
  it("accepts more than 16 steps when the request has them: the limit is only asked of the model", () => {
    const many = Array.from({ length: 17 }, (_, i) => entry(i));
    expect(readReview({ ...base, steps: many }, 17).steps).toHaveLength(17);
  });
});

describe("report chart request contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(chartSchema)).toMatchSnapshot(); });
  const text = "Me trego grafikun e porosive per 30 ditet e fundit";
  const cases: unknown[] = [...shapes, { range: 30, kind: "line", evidence: "30 ditet", more: 1 }, { range: 30, kind: "line" }];
  for (const range of [7, 30, 90, 14, "30", null]) for (const kind of ["line", "bar", "pie", null])
    for (const evidence of ["30 ditet", "", " ", "javen", null]) cases.push({ range, kind, evidence });
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => readChartRequest(value, text))).toMatchSnapshot();
  });
});
