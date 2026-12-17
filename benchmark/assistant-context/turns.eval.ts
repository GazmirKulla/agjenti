import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

/**
 * Intelligence correctness and context optimization, 17 December 2026 (docs/research/
 * business-assistant-intelligence-correctness-and-context-2026-12-17.md). Research only: nothing here changes production code.
 *
 * Replays the shapes of the production turns 90b794a6, 2741ac3d and V5 (8e8a4c36) through the REAL planner path
 * (planRequest: readProposal, readerArgs, runSearch, repairs, the schema per attempt, finish) with a SCRIPTED model and a
 * synthetic business, and records what every planner call sent. Harness as analytical-completeness.fixtures.integration.test.ts.
 *
 * What it proves: what the server accepts, refuses, charges and offers, and the exact serialized composition of each
 * attempt (characters, not tokens). What it does not prove: which arguments the real model wrote (production logs keep
 * only codes) or how the real model would behave after a fix. No model, database or network.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const m = vi.hoisted(() => ({ model: vi.fn(), events: vi.fn(), writes: [] as string[], tables: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>, analyticsAsked: [] as string[], logs: [] as string[] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: unknown) => void m.events(events) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike", "eq"]) chain[name] = () => chain;
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const rows = () => m.tables[table] ?? null;
    chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(rows()) ? (rows() as unknown[])[0] ?? null : rows(), error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows() ?? [], error: null, count: Array.isArray(rows()) ? (rows() as unknown[]).length : 0 }).then(resolve);
    return chain;
  },
  rpc: (name: string, args: { p_metric?: string }) => name === "allowed_business_modules" ? Promise.resolve({ data: null, error: null })
    : name === "assistant_analytics" ? { abortSignal: () => { m.analyticsAsked.push(String(args.p_metric)); return Promise.resolve(args.p_metric && m.analytics[args.p_metric]
      ? { data: m.analytics[args.p_metric], error: null } : { data: null, error: { message: "analytics_unknown_metric" } }); } }
    : (m.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async () => ({ userId: ME, business: { id: BUSINESS, name: "Biznesi", catalog_source: "internal" } }),
  configurationActor: async () => { throw new Error("not in this eval"); },
}));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => null }));

import { planRequest } from "@/lib/business-assistant/service";
import { toActionPlan } from "@/lib/business-assistant/action-plan";
import { readProposal } from "@/lib/business-assistant/model";
import { METRICS } from "@/lib/business-assistant/analytics/catalog";
import { parseBlocks, MAX_BLOCKS } from "@/lib/business-assistant/blocks";
import type { AutomationProposal } from "@/lib/business-assistant/automation-proposal";
import type { Access } from "@/lib/business-assistant/ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const access = (): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge", "products"], catalogSource: "internal", session: { slug: "biz", request } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const analytics = (args: Record<string, string>) => proposal({ action: "search", changes: [{ field: "kind", value: "analytics" }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const rpc = (n: number, groups: { key: string; label: string; value: number }[] | null = null, money = false) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z",
  countedUntil: "2026-12-17T01:20:00Z", generatedAt: "2026-12-17T01:20:00Z",
  totals: money ? [{ currency: "ALL", n, total: n, value: 147850 }, { currency: "EUR", n: 2, total: 2, value: 363 }] : [{ currency: null, n, total: n, value: n }],
  previous: null, pending: null, excluded: null, gaps: {}, groups: groups?.map(g => ({ ...g, currency: null, n: g.value, total: g.value })) ?? null, groupCounts: groups ? { "": groups.length } : null });

type Req = { instructions: string; input: string; text: { format: { schema: unknown } } };
const sent = (): Req[] => m.model.mock.calls.map(c => c[0] as Req);
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 10);
const len = (v: unknown) => v === undefined ? 0 : JSON.stringify(v).length;
const lcp = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const actionsOf = (r: Req) => ((r.text.format.schema as { properties: { action: { enum: string[] } } }).properties.action.enum);

/** One planner call, as serialized: the parts' sizes (characters) and where it first differs from the call before. */
function anatomy(r: Req, previous?: Req) {
  const input = JSON.parse(r.input) as Record<string, unknown>;
  const data = (input.data ?? {}) as Record<string, unknown>;
  const schema = JSON.stringify(r.text.format.schema);
  // Two hypotheses for the provider's cached prefix (not verified here): schema before instructions (OpenAI's
  // documentation for Structured Outputs), or instructions first with the schema elsewhere.
  const withSchema = schema + r.instructions + r.input, without = r.instructions + r.input;
  const prev = previous && { withSchema: JSON.stringify(previous.text.format.schema) + previous.instructions + previous.input, without: previous.instructions + previous.input };
  const firstInputDiff = previous ? lcp(r.input, previous.input) : 0;
  return {
    instructions: r.instructions.length, instructionsHash: hash(r.instructions), schema: schema.length, schemaHash: hash(schema), input: r.input.length,
    actions: actionsOf(r).length, search: actionsOf(r).includes("search"),
    top: Object.fromEntries(Object.keys(input).map(k => [k, len(input[k])])),
    data: Object.fromEntries(Object.keys(data).map(k => [k, len(data[k])])),
    nowAt: r.input.indexOf("\"now\""),
    sharedWithPrevious: prev ? { schemaFirst: lcp(withSchema, prev.withSchema), instructionsFirst: lcp(without, prev.without), inputFirstDiffAt: firstInputDiff,
      inputFirstDiffKey: r.input.slice(Math.max(0, r.input.lastIndexOf("\"", r.input.lastIndexOf("\":", firstInputDiff) - 1)), r.input.lastIndexOf("\":", firstInputDiff) + 1) } : null,
  };
}
const report: Record<string, unknown> = {};
afterAll(() => { if (process.env.TURNS_BENCH_OUT) writeFileSync(process.env.TURNS_BENCH_OUT, JSON.stringify(report, null, 1)); });

beforeEach(() => {
  vi.clearAllMocks(); m.model.mockReset(); m.writes = []; m.analyticsAsked = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: true,
    attention_understanding: true, proactive_actions: true, learning_reflection: true } };
  m.analytics = { "orders.count": rpc(59), "orders.value": rpc(59, null, true), "items.units": rpc(130, [{ key: "p1", label: "Puzzle A", value: 40 }, { key: "p2", label: "Puzzle B", value: 30 }]) };
});
type PlanningLine = { repairs: { proposal: number }; searches: string[]; modelStarted: number };
const planningLog = () => {
  const spy = vi.spyOn(console, "info").mockImplementation((tag: unknown, body: unknown) => { if (tag === "[assistant.planning]") m.logs.push(String(body)); });
  const done = (): PlanningLine => { spy.mockRestore(); return JSON.parse(m.logs.pop() ?? "{}"); };
  return { done };
};
const invalidReads = () => m.events.mock.calls.flat(2).filter((e: { capability?: string; point?: string }) => e.capability === "assistant.reader" && e.point === "invalid");

describe("R1 (90b794a6): two refused group_by requests leave no attempt to read the order value", () => {
  it("five calls, two reads, the last attempt cannot search, orders.value never read", async () => {
    const log = planningLog();
    m.model
      .mockResolvedValueOnce(analytics({ metric: "orders.count", period: "this_month" }))
      .mockResolvedValueOnce(analytics({ metric: "orders.value", period: "this_month", group_by: "product" }))   // refused: contract:group_by
      .mockResolvedValueOnce(analytics({ metric: "orders.count", period: "this_month", group_by: "product" }))   // refused: contract:group_by
      .mockResolvedValueOnce(analytics({ metric: "items.units", period: "this_month", group_by: "product", sort: "value_desc", limit: "10" }))
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "59 porosi; produktet kryesore ... Vlera nuk është e disponueshme në të dhënat e lexuara." }));
    const result = await planRequest(access(), "Bëj një analizë të plotë të porosive dhe produkteve këtë muaj.", []);
    const planning = log.done();
    const calls = sent();
    expect(calls).toHaveLength(5);
    expect(planning.repairs.proposal).toBe(2);
    expect(invalidReads().map((e: { reason?: string }) => e.reason)).toEqual(["contract:group_by", "contract:group_by"]);
    expect(m.analyticsAsked).toEqual(["orders.count", "items.units"]);
    // The refusal told the model which metrics group by product (the contract is not silent):
    const repair = (JSON.parse(calls[2].input).data.proposalRepair) as { diagnostic: string };
    expect(repair.diagnostic).toContain("metrics that group by product: items.units|items.value");
    // Attempt index 4 removes search from the schema: the order value cannot be read any more, with 1 of 3 searches unused.
    expect(actionsOf(calls[4]).includes("search")).toBe(false);
    expect(JSON.parse(calls[4].input).searchesLeft).toBe(0);
    expect(METRICS["orders.value"].status).toBe("available");
    expect(result.message).toBeTruthy();
    report.R1 = { calls: calls.map((r, i) => anatomy(r, calls[i - 1])), planning };
  });
});

describe("R2 (2741ac3d): an answer that leaves out a readable part is accepted with capacity left", () => {
  it("four calls, products never read, search and one search still available on the answering call", async () => {
    const log = planningLog();
    m.model
      .mockResolvedValueOnce(analytics({ metric: "orders.count", period: "this_month", compare: "previous_elapsed" }))
      .mockResolvedValueOnce(analytics({ metric: "orders.value", period: "this_month", compare: "previous_elapsed" }))
      .mockResolvedValueOnce(analytics({ metric: "orders.count", period: "this_month", compare: "previous_elapsed" }))   // repeated: repair
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "Porositë dhe vlera u krahasuan. Produktet nuk mund t'i krahasoj pa të dhëna të verifikuara." }));
    await planRequest(access(), "Krahaso këtë muaj me muajin e kaluar për porositë, vlerën dhe produktet.", []);
    const planning = log.done();
    const calls = sent();
    expect(calls).toHaveLength(4);
    expect([...new Set(m.analyticsAsked)]).toEqual(["orders.count", "orders.value"]);
    expect(planning.repairs.proposal).toBe(1);
    const last = JSON.parse(calls[3].input) as { searchesLeft: number };
    expect(actionsOf(calls[3]).includes("search")).toBe(true);
    expect(last.searchesLeft).toBe(1);
    // items.units / items.value are available and group by product: the omission was "not read", not "unavailable".
    expect(METRICS["items.units"].status).toBe("available");
    report.R2 = { calls: calls.map((r, i) => anatomy(r, calls[i - 1])), planning };
  });
});

describe("R3 (V5): an automation plan needs no stated reading of who acts, and repeats a capability as separate steps", () => {
  it("readProposal accepts automation_plan with no assumptions and no questions", () => {
    const p = readProposal({ planRelation: null, choices: [], id: null, message: "", changes: [], action: "automation_plan",
      automation: { requestedBehaviors: [{ description: "Përgjigju për afatet e dërgesës", capabilityKeys: ["knowledge.answer"] }], assumptions: [], clarificationQuestions: [] } });
    expect(p.action).toBe("automation_plan");
    expect(p.automation?.assumptions).toEqual([]);
  });
  it("toActionPlan turns four behaviors on one capability into four steps with the same title", () => {
    const behaviors = ["afatet", "kostoja", "shtetet", "gjurmimi"].map(d => ({ description: `Përgjigju për ${d}`, capabilityKeys: ["knowledge.answer"], readiness: "ready" as const }));
    const plan = toActionPlan({ proposalId: "p", assumptions: [], requestedBehaviors: [...behaviors, { description: "Kalo te stafi", capabilityKeys: ["staff.handoff"], readiness: "ready" as const }],
      requiredCapabilities: [] } as unknown as AutomationProposal, "Bëj një plan për klientët që pyesin për dërgesën.", []);
    expect(plan.steps.map(s => s.title)).toEqual(["Përgjigje për klientët", "Përgjigje për klientët", "Përgjigje për klientët", "Përgjigje për klientët", "Kalimi i bisedës te stafi"]);
    expect(plan.assumptions).toEqual([]);
  });
});

describe("R4: a reply of five blocks (assistant-five-block-reply-omission.md), after the 5-block migration", () => {
  it("five blocks are kept whole, the Sources last; parseBlocks still cuts past MAX_BLOCKS (a sixth)", () => {
    // Stand-ins of the same block types finish assembles (tables, surface, currency parts, Sources), as valid metrics blocks.
    // Before 20261231220000 MAX_BLOCKS was 4 and the Sources were the block dropped.
    const block = (title: string) => ({ type: "metrics", version: 1, title, items: [{ label: "x", value: 1 }] });
    const blocks = ["Tabela e grupeve", "Tabela e produkteve", "Sipërfaqja", "Vlerat sipas monedhës", "Burimet"].map(block);
    expect(MAX_BLOCKS).toBe(5);
    const kept = parseBlocks(blocks);
    expect(kept).toHaveLength(5);
    expect((kept.at(-1) as { title?: string }).title).toBe("Burimet");
    expect(parseBlocks([...blocks, block("E gjashta")])).toHaveLength(5);
  });
});

/* ------------------------------------------------------------------------------------------------------------------
 * Part C (second batch, 17 December): characterizations that a proposed fix must keep. Current behavior, not the fix.
 * ---------------------------------------------------------------------------------------------------------------- */
const bad = (metric: string) => analytics({ metric, period: "this_month", group_by: "product" }); // contract:group_by (orders.*)
type Effects = { calls: number; answered: unknown; failure?: string; message?: string; thrown?: string };
async function budget(script: unknown[], text = "Bëj një analizë të plotë të porosive dhe produkteve këtë muaj."): Promise<Effects & { asked: string[] }> {
  const log = planningLog();
  for (const step of script) m.model.mockResolvedValueOnce(step);
  let message: string | undefined, thrown: string | undefined;
  try { message = (await planRequest(access(), text, [])).message; } catch (e) { thrown = (e as Error).constructor.name; }
  const planning = log.done() as PlanningLine & { answered?: unknown; failure?: string };
  return { calls: sent().length, answered: planning.answered, failure: planning.failure, message, thrown, asked: [...new Set(m.analyticsAsked)] };
}

describe("R5 (P0-3): the attempt budget, case by case, with the partial reply (permanent tests: src/lib/business-assistant/partial-recovery.test.ts)", () => {
  it("no readings: three contract refusals end the turn on the third call; nothing was read", async () => {
    const r = await budget([bad("orders.value"), bad("orders.count"), bad("orders.value")]);
    expect(r).toMatchObject({ calls: 3, thrown: "AssistantError", failure: "unsupported_search", asked: [] });
    report.R5_none = r;
  });
  it("partial readings: one read, then three refusals: since P0-3 the read is the partial reply (4 calls, answered false)", async () => {
    const r = await budget([analytics({ metric: "orders.count", period: "this_month" }), bad("orders.value"), bad("orders.count"), bad("orders.value")]);
    expect(r).toMatchObject({ calls: 4, answered: false, failure: "unsupported_search", asked: ["orders.count"] });
    expect(r.thrown).toBeUndefined();
    expect(r.message).toMatch(/^Nuk arrita ta përfundoj përgjigjen/);
    report.R5_partial = r;
  });
  it("refusal on the final permitted attempt (5th call, second repair): since P0-3 the readings are the partial reply instead of the generic text", async () => {
    const r = await budget([analytics({ metric: "orders.count", period: "this_month" }), analytics({ metric: "items.units", period: "this_month" }),
      analytics({ metric: "orders.value", period: "this_month" }), bad("orders.value"),
      proposal({ action: "clarify", id: "not-a-uuid", message: "59 porosi" })]);
    expect(r.calls).toBe(5);
    expect(r.thrown).toBeUndefined();
    expect(r.answered).toBe(false);
    expect(r.asked).toEqual(["orders.count", "items.units", "orders.value"]);
    expect(r.message).toMatch(/^Nuk arrita ta përfundoj përgjigjen/);
    report.R5_final = r;
  });
  it("no model call remains after the fifth: the loop is the only caller of askModel", async () => {
    m.model.mockResolvedValue(analytics({ metric: "orders.count", period: "this_month", compare: "previous_elapsed" }));
    const r = await budget([]);
    expect(r.calls).toBeLessThanOrEqual(5);
    report.R5_ceiling = r;
  });
  it("after a step that may change data, a failure is never an answer: an unknown operation key on the last attempts throws", async () => {
    const op = proposal({ action: "operation", changes: [{ field: "key", value: "not.registered" }, { field: "input", value: "{}" }] });
    const r = await budget([op, op, op], "Ndrysho çmimin e Puzzle A në 900.");
    expect(r.thrown).toBe("AssistantError");
    expect(m.writes).toEqual([]);
    report.R5_effect = r;
  });
});

describe("R6 (intent and coverage): what a verbatim quote and a declared list can and cannot guarantee", () => {
  it("both agents' quote checks prove only that the words occur, not what they mean", async () => {
    const { quotes } = await import("@/lib/orchestration/transition");
    // Negation: the quote occurs inside a sentence that refuses it.
    expect(quotes("Mos më bëj plan për agjentin, dua vetëm këshilla.", "plan për agjentin")).toBe(true);
    // Misleading: the quote belongs to an earlier, rejected option the owner names only to reject it.
    expect(quotes("Jo si herën e kaluar me plan sjelljeje; tani dua analizë.", "plan sjelljeje")).toBe(true);
    // Ambiguous reference: "atë" refers to something outside the message; any quote of it passes.
    expect(quotes("Bëje atë si më parë.", "atë")).toBe(true);
    // Continuation: the operative content is in history, the quote can only cite the current message.
    expect(quotes("Po, vazhdo.", "vazhdo")).toBe(true);
    // Fabrication is the one thing it does catch.
    expect(quotes("Krahaso porositë.", "krahaso produktet")).toBe(false);
  });
  it("a declared coverage list is checked only against itself: nothing ties it to the parts the owner asked for", () => {
    // The request names three parts; a model that declares two and answers two is internally consistent.
    const declared = ["orders.count", "orders.value"], answered = ["orders.count", "orders.value"];
    expect(declared.every(p => answered.includes(p))).toBe(true);
    // R2 is exactly this shape: products were asked and are available, yet nothing in the contract names them.
    expect(METRICS["items.units"].status).toBe("available");
  });
});

describe("R7 (stable schema): what varies in the schema across a turn and which constraints the variation carries", () => {
  it("R1's five calls: distinct schemas, and the constraints that are per-turn (action enum, presentation keys)", async () => {
    m.model
      .mockResolvedValueOnce(analytics({ metric: "orders.count", period: "this_month" }))
      .mockResolvedValueOnce(bad("orders.value")).mockResolvedValueOnce(bad("orders.count"))
      .mockResolvedValueOnce(analytics({ metric: "items.units", period: "this_month", group_by: "product", sort: "value_desc", limit: "10" }))
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "59 porosi." }));
    await planRequest(access(), "Bëj një analizë të plotë të porosive dhe produkteve këtë muaj.", []);
    const rows = sent().map(r => {
      const schema = r.text.format.schema as { properties: Record<string, unknown> };
      const presentation = schema.properties.presentation;
      const enums = (v: unknown): number => !v || typeof v !== "object" ? 0
        : Object.entries(v as Record<string, unknown>).reduce((n, [k, x]) => n + (k === "enum" && Array.isArray(x) ? x.length : k === "const" ? 1 : enums(x)), 0);
      return { size: JSON.stringify(schema).length, hash: hash(JSON.stringify(schema)), actions: actionsOf(r).length,
        presentation: presentation ? JSON.stringify(presentation).length : 0, presentationEnumValues: enums(presentation) };
    });
    const distinct = new Set(rows.map(r => r.hash)).size;
    expect(distinct).toBeGreaterThan(1);
    report.R7 = { rows, distinct };
  });
});
