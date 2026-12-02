import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { fragmentHint, readFragmentHint } from "./fragment-observation";
import { acceptInterest, INTEREST_KINDS } from "./interest-reading";
import { z } from "zod";

// Verbatim copies of the schemas and checks before the Zod contracts. Remove them once the contracts have run live.
const legacyFragmentSchema = { type: "object", additionalProperties: false, required: ["kind"],
  properties: { kind: { type: "string", enum: ["fragment","continuation","close","separate"] } } };
const legacyFragment = (value: any) => value && Object.keys(value).length === 1 && ["fragment","continuation","close","separate"].includes(value.kind) ? value.kind : "separate"; // eslint-disable-line @typescript-eslint/no-explicit-any
const legacyInterestSchema = {
  type: "object", additionalProperties: false, required: ["shown", "kind", "summary", "evidence"],
  properties: {
    shown: { type: "boolean" },
    kind: { type: "string", enum: ["price", "availability", "contact", "purchase", "none"] },
    summary: { type: "string" },
    evidence: { type: "string" },
  },
};
function legacyInterest(value: unknown, message: string) {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.shown !== true || !["price", "availability", "contact", "purchase"].includes(String(v.kind))) return null;
  const summary = typeof v.summary === "string" ? v.summary.trim().slice(0, 300) : "";
  const evidence = typeof v.evidence === "string" ? v.evidence.trim() : "";
  const normal = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ");
  if (!summary || !evidence || !normal(message).includes(normal(evidence))) return null;
  return { kind: v.kind, summary };
}

const values: unknown[] = [null, undefined, "", "fragment", 1, true, [], ["fragment"], {}];
describe("fragment hint contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(modelJsonSchema(fragmentHint))).toEqual(canonical(legacyFragmentSchema));
  });
  const cases: unknown[] = [...values, ...["fragment", "continuation", "close", "separate", "other", "", null, 1].map(kind => ({ kind })), { kind: "close", more: 1 }, { other: "close" }];
  it.each(cases.map(value => [JSON.stringify(value) ?? "undefined", value]))("reads %s like before", (_label, value) => {
    expect(readFragmentHint(structuredClone(value))).toBe(legacyFragment(structuredClone(value)));
  });
});

describe("interest reading contract (Zod)", () => {
  it("gives the model the same schema", () => {
    const zod = modelJsonSchema(z.object({ shown: z.boolean(), kind: z.enum(INTEREST_KINDS), summary: z.string(), evidence: z.string() }));
    expect(canonical(zod)).toEqual(canonical(legacyInterestSchema));
    expect(propertyOrder(zod)).toEqual(propertyOrder(legacyInterestSchema));
  });
  const message = "Sa kushton  bluza e kuqe? Dua ta blej";
  const base = { shown: true, kind: "price", summary: "Çmimi i bluzës", evidence: "sa kushton bluza" };
  const cases: unknown[] = [...values, base, { ...base, more: 1 }, { ...base, summary: "x".repeat(400) }, { ...base, summary: "  Çmimi  " }];
  for (const shown of [true, false, "true", 1, null]) cases.push({ ...base, shown });
  for (const kind of [...INTEREST_KINDS, "discount", "", null, 3]) cases.push({ ...base, kind });
  for (const summary of ["", "  ", "x", null, 5]) cases.push({ ...base, summary });
  for (const evidence of ["", " ", "SA  KUSHTON", "dua ta blej", "falas", null, 5]) cases.push({ ...base, evidence });
  for (const key of Object.keys(base)) cases.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
  it.each(cases.map(value => [JSON.stringify(value) ?? "undefined", value]))("reads %s like before", (_label, value) => {
    expect(acceptInterest(structuredClone(value), message)).toEqual(legacyInterest(structuredClone(value), message));
  });
  it("refuses a kind written as a list, which the old check let through as text", () => {
    // Strict mode cannot produce it; the old check turned ["price"] into "price" with String() and returned the list.
    expect(legacyInterest({ ...base, kind: ["price"] }, message)?.kind).toEqual(["price"]);
    expect(acceptInterest({ ...base, kind: ["price"] }, message)).toBeNull();
  });
});
