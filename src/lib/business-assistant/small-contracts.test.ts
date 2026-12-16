import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { briefingSchema, readBriefingIntent } from "./briefing-intent";
import { briefingPeriods } from "./briefing-model";
import { readIndependence, relationSchema } from "./request-relation";
import { readWorkflowRequest, workflowRequestSchema } from "./workflow-request";

const without = (base: Record<string, unknown>) => Object.keys(base).map(key => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key)));
const shapes: unknown[] = [null, undefined, "x", 3, [], {}];

describe("briefing intent contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(briefingSchema)).toMatchSnapshot(); });
  const text = "Me jep nje permbledhje te dites se sotme";
  const base = { period: "today", evidence: "permbledhje te dites" };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const period of [...briefingPeriods, "month", "", null, 1]) for (const evidence of ["permbledhje", "", " ", "javes", null]) cases.push({ period, evidence });
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => readBriefingIntent(value, text))).toMatchSnapshot();
  });
});

describe("request relation contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(relationSchema)).toMatchSnapshot(); });
  const message = "Tani dua te shtoj nje produkt te ri";
  const base = { relation: "independent", evidence: "shtoj nje produkt" };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const relation of ["independent", "related", "uncertain", "other", null]) for (const evidence of ["produkt", "", "  ", "fshij", null, 2]) cases.push({ relation, evidence });
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => readIndependence(value, message))).toMatchSnapshot();
  });
});

describe("workflow request contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => { expect(schemaText(workflowRequestSchema)).toMatchSnapshot(); });
  const request = "Publikoje procesin e ri te porosive";
  const base = { mode: "publish", quote: "Publikoje procesin", question: "", candidateHash: "h1", revision: 4 };
  const cases: unknown[] = [...shapes, base, { ...base, more: 1 }, ...without(base)];
  for (const mode of ["publish", "draft", "preview", "read", "clarify", "delete", null])
    for (const question of ["", "  ", "Cilin proces?", "x".repeat(1000), "x".repeat(1001), null]) cases.push({ ...base, mode, question });
  for (const quote of ["", " ", "Publikoje", "Fshije", null]) cases.push({ ...base, quote });
  for (const candidateHash of ["h1", "h2", "", null]) cases.push({ ...base, candidateHash });
  for (const revision of [4, 3, 4.5, "4", null]) cases.push({ ...base, revision });
  it("accepts and refuses each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), value => readWorkflowRequest(value, { request, candidateHash: "h1", revision: 4 }))).toMatchSnapshot();
  });
});

describe("the analytics contract and the delivery country", () => {
  it("lets the orders' metrics group and filter by country, a code or unknown, and no other metric", async () => {
    const { READER_CONTRACTS } = await import("./reader-contracts");
    const args = READER_CONTRACTS.analytics.args;
    expect(args.safeParse({ metric: "orders.count", period: "this_month", group_by: "country" }).success).toBe(true);
    expect(args.safeParse({ metric: "orders.value", period: "this_month", country: "XK" }).success).toBe(true);
    expect(args.safeParse({ metric: "orders.average", period: "this_month", country: "unknown" }).success).toBe(true);
    expect(args.safeParse({ metric: "orders.count", period: "this_month", country: "Kosovë" }).success).toBe(false);
    expect(args.safeParse({ metric: "items.units", period: "this_month", group_by: "country" }).success).toBe(false);
    expect(args.safeParse({ metric: "messages.inbound", period: "this_month", country: "AL" }).success).toBe(false);
  });
});
