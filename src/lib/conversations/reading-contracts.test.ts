import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { fragmentHint, readFragmentHint } from "./fragment-observation";
import { acceptInterest, INTEREST_KINDS } from "./interest-reading";
import { z } from "zod";

const values: unknown[] = [null, undefined, "", "fragment", 1, true, [], ["fragment"], {}];
describe("fragment hint contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(modelJsonSchema(fragmentHint))).toMatchSnapshot();
  });
  const cases: unknown[] = [...values, ...["fragment", "continuation", "close", "separate", "other", "", null, 1].map(kind => ({ kind })), { kind: "close", more: 1 }, { other: "close" }];
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), readFragmentHint)).toMatchSnapshot();
  });
});

describe("interest reading contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(modelJsonSchema(z.object({ shown: z.boolean(), kind: z.enum(INTEREST_KINDS), summary: z.string(), evidence: z.string() })))).toMatchSnapshot();
  });
  const message = "Sa kushton  bluza e kuqe? Dua ta blej";
  const base = { shown: true, kind: "price", summary: "Çmimi i bluzës", evidence: "sa kushton bluza" };
  const cases: unknown[] = [...values, base, { ...base, more: 1 }, { ...base, summary: "x".repeat(400) }, { ...base, summary: "  Çmimi  " }];
  for (const shown of [true, false, "true", 1, null]) cases.push({ ...base, shown });
  for (const kind of [...INTEREST_KINDS, "discount", "", null, 3]) cases.push({ ...base, kind });
  for (const summary of ["", "  ", "x", null, 5]) cases.push({ ...base, summary });
  for (const evidence of ["", " ", "SA  KUSHTON", "dua ta blej", "falas", null, 5]) cases.push({ ...base, evidence });
  for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => acceptInterest(value, message))).toMatchSnapshot();
  });
  it("refuses a kind written as a list", () => {
    // Strict mode cannot produce it; the old check turned ["price"] into "price" with String() and kept the list.
    expect(acceptInterest({ ...base, kind: ["price"] }, message)).toBeNull();
  });
});
