import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { briefingSchema, readBriefingIntent } from "./briefing-intent";
import { briefingPeriods } from "./briefing-model";
import { readIndependence, relationSchema } from "./request-relation";
import { readWorkflowRequest, workflowRequestSchema } from "./workflow-request";

// Verbatim copies of the schemas and checks before the Zod contracts. Remove them once the contracts have run live.
const legacyBriefingSchema = {
  type: "object", additionalProperties: false, required: ["period","evidence"], properties: {
    period: { type: ["string","null"], enum: [...briefingPeriods,null] }, evidence: { type: ["string","null"] },
  },
};
const legacyBriefing = (v: any, text: string) => v && Object.keys(v).length === 2 && briefingPeriods.includes(v.period) // eslint-disable-line @typescript-eslint/no-explicit-any
  && typeof v.evidence === "string" && v.evidence.trim() && text.includes(v.evidence) ? v.period : null;
const legacyRelationSchema = {
  type: "object", additionalProperties: false, required: ["relation", "evidence"], properties: {
    relation: { type: "string", enum: ["independent", "related", "uncertain"] }, evidence: { type: "string" },
  },
};
const legacyRelation = (result: any, message: string) => Boolean(result && Object.keys(result).length === 2 && result.relation === "independent" // eslint-disable-line @typescript-eslint/no-explicit-any
  && typeof result.evidence === "string" && Boolean(result.evidence.trim()) && message.includes(result.evidence));
const legacyWorkflowSchema = {
  type: "object", additionalProperties: false, required: ["mode", "quote", "question", "candidateHash", "revision"], properties: {
    mode: { type: "string", enum: ["publish", "draft", "preview", "read", "clarify"] }, quote: { type: "string" }, question: { type: "string" }, candidateHash: { type: "string" }, revision: { type: "integer" },
  },
};
function legacyWorkflow(v: any, request: string, candidateHash: string, revision: number) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!v || !["publish", "draft", "preview", "read", "clarify"].includes(v.mode) || typeof v.quote !== "string" || !v.quote.trim() || !request.includes(v.quote)
    || typeof v.question !== "string" || v.question.length > 1000 || v.candidateHash !== candidateHash || v.revision !== revision
    || (v.mode !== "clarify" && v.question.trim())) throw new Error("x");
  return { mode: v.mode, quote: v.quote, question: v.question, candidateHash: v.candidateHash, revision: v.revision };
}
const outcome = (run: () => unknown) => { try { return { ok: true, value: JSON.stringify(run()) }; } catch { return { ok: false }; } };
const label = (value: unknown) => JSON.stringify(value)?.slice(0, 140) ?? "undefined";
const without = (base: Record<string, unknown>) => Object.keys(base).map(key => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
const shapes: unknown[] = [null, undefined, "x", 3, [], {}];

describe("briefing intent contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(briefingSchema)).toEqual(canonical(legacyBriefingSchema));
    expect(propertyOrder(briefingSchema)).toEqual(propertyOrder(legacyBriefingSchema));
  });
  const text = "Me jep nje permbledhje te dites se sotme";
  const base = { period: "today", evidence: "permbledhje te dites" };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const period of [...briefingPeriods, "month", "", null, 1]) for (const evidence of ["permbledhje", "", " ", "javes", null]) cases.push({ period, evidence });
  it.each(cases.map(v => [label(v), v]))("reads %s like before", (_l, value) => {
    expect(readBriefingIntent(structuredClone(value), text)).toEqual(legacyBriefing(structuredClone(value), text));
  });
});

describe("request relation contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(relationSchema)).toEqual(canonical(legacyRelationSchema));
    expect(propertyOrder(relationSchema)).toEqual(propertyOrder(legacyRelationSchema));
  });
  const message = "Tani dua te shtoj nje produkt te ri";
  const base = { relation: "independent", evidence: "shtoj nje produkt" };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const relation of ["independent", "related", "uncertain", "other", null]) for (const evidence of ["produkt", "", "  ", "fshij", null, 2]) cases.push({ relation, evidence });
  it.each(cases.map(v => [label(v), v]))("reads %s like before", (_l, value) => {
    expect(readIndependence(structuredClone(value), message)).toBe(legacyRelation(structuredClone(value), message));
  });
});

describe("workflow request contract (Zod)", () => {
  it("gives the model the same schema", () => {
    expect(canonical(workflowRequestSchema)).toEqual(canonical(legacyWorkflowSchema));
    expect(propertyOrder(workflowRequestSchema)).toEqual(propertyOrder(legacyWorkflowSchema));
  });
  const request = "Publikoje procesin e ri te porosive";
  const base = { mode: "publish", quote: "Publikoje procesin", question: "", candidateHash: "h1", revision: 4 };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const mode of ["publish", "draft", "preview", "read", "clarify", "delete", null])
    for (const question of ["", "  ", "Cilin proces?", "x".repeat(1000), "x".repeat(1001), null]) cases.push({ ...base, mode, question });
  for (const quote of ["", " ", "Publikoje", "Fshije", null]) cases.push({ ...base, quote });
  for (const candidateHash of ["h1", "h2", "", null]) cases.push({ ...base, candidateHash });
  for (const revision of [4, 3, 4.5, "4", null]) cases.push({ ...base, revision });
  it.each(cases.map(v => [label(v), v]))("accepts and refuses %s like before", (_l, value) => {
    expect(outcome(() => readWorkflowRequest(structuredClone(value), { request, candidateHash: "h1", revision: 4 })))
      .toEqual(outcome(() => legacyWorkflow(structuredClone(value), request, "h1", 4)));
  });
});
