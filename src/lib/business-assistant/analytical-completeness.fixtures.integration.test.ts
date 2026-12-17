import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F-A … F-D (docs/research/business-assistant-analytical-completeness-plan.md §4): the four analytical cases through the
 * real planner path (readProposal, the readers, citations, composition, finish), with a SCRIPTED model and synthetic
 * rows. Harness as generative-ui.integration.test.ts.
 *
 * What this proves, and what it does not:
 * - Deterministic guarantees (server code): what evidence and offer the model receives, what is stored and shown, the
 *   sources, the guards. These hold whatever the model writes.
 * - Scripted characterization: each case has a complete answer and a degraded one written as a model might; the
 *   acceptance checks pass the first and fail the second, which shows the checks discriminate. A scripted model does
 *   NOT show that the real model follows the instructions: that needs a real-model evaluation (not run, paid).
 * Placeholder statements, product names and quotes; two languages where wording matters.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = (n: number) => `55555555-5555-4555-8555-5555555555${String(n).padStart(2, "0")}`;
const PRODUCT = (n: number) => `77777777-7777-4777-8777-7777777777${String(n).padStart(2, "0")}`;
const m = vi.hoisted(() => ({
  model: vi.fn(), events: vi.fn(), writes: [] as string[], tables: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>,
  loadAttention: vi.fn(), loadFindings: vi.fn(), loadLearning: vi.fn(),
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: unknown) => void m.events(events) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"]) chain[name] = () => chain;
    chain.eq = (key: string, value: unknown) => { filters.push([key, value]); return chain; };
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const rows = () => {
      const data = m.tables[table];
      if (!Array.isArray(data)) return data ?? null;
      return data.filter(row => filters.every(([k, v]) => !(k in (row as object)) || (row as Record<string, unknown>)[k] === v));
    };
    chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(rows()) ? (rows() as unknown[])[0] ?? null : rows(), error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows() ?? [], error: null }).then(resolve);
    return chain;
  },
  // The analytics function answers from the fixture's rows; any other function is refused as a possible write.
  rpc: (name: string, args: { p_metric?: string }) => name === "allowed_business_modules" ? Promise.resolve({ data: null, error: null })
    : name === "assistant_analytics" ? { abortSignal: () => Promise.resolve(args.p_metric && m.analytics[args.p_metric]
      ? { data: m.analytics[args.p_metric], error: null } : { data: null, error: { message: "analytics_unknown_metric" } }) }
    : (m.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    if (businessId !== BUSINESS) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Biznesi", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));
vi.mock("./proactive-actions-service", async original => ({
  ...await original<typeof import("./proactive-actions-service")>(),
  ownerAccess: async (slug: string) => {
    if (slug !== "biz") throw Object.assign(new Error("Briefing unavailable"), { status: 403 });
    return { userId: ME, businessId: BUSINESS, name: "Biznesi" };
  },
  actionsEnabled: async () => true,
}));
vi.mock("./attention", () => ({ loadAttention: m.loadAttention }));
vi.mock("./attention-findings-service", () => ({ loadFindings: m.loadFindings }));
vi.mock("./learning-service", () => ({ loadLearning: m.loadLearning }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => null }));

import { planRequest, MAX_SEARCHES } from "./service";
import { findingSupportId } from "./reader-datasets";
import { blockCaption } from "./blocks";
import { markersIn, planGaps, rawMetricKeys, ungroundedNumbers } from "./analytical-acceptance.fixture";
import { METRICS } from "./analytics/catalog";
import type { Access } from "./ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const access = (): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal", session: { slug: "biz", request } });
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => proposal({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
type Input = { data?: { searchResult?: Result; earlierSearchResults?: Result[] }; presentation?: { datasets: { id: string; label: string; evidence?: string }[] }; readers?: { kind: string; metrics?: Record<string, { about: string; groupBy?: string[]; unavailable?: string }> }[] };
type Result = { kind: string; status: string; complete: boolean; facts?: { class: string; text?: string; cite?: string; quoteMarker?: string; values?: Record<string, unknown> }[] };
const inputOf = (call: number): Input => JSON.parse(m.model.mock.calls[call][0].input);
const lastInput = () => m.model.mock.calls[m.model.mock.calls.length - 1][0].input as string;
/** A scripted answer written from what the model was given: the facts of every result this request read. */
const answer = (write: (facts: NonNullable<Result["facts"]>, input: Input) => { message: string; presentation?: unknown }) =>
  async (req: { input: string }) => {
    const input = JSON.parse(req.input) as Input;
    const results = [...input.data?.earlierSearchResults ?? [], ...input.data?.searchResult ? [input.data.searchResult] : []];
    return proposal({ action: "clarify", ...write(results.flatMap(r => r.facts ?? []), input) });
  };
const presentationEvents = () => m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.presentation");
const proseOf = (blocks: unknown[] | undefined) => ((blocks ?? []).find(b => (b as { type: string }).type === "surface") as { components: { type: string; text?: string }[] } | undefined)
  ?.components.filter(c => c.type === "prose").map(c => c.text!) ?? [];

const finding = (id: string, statement: string, o: { hypothesis?: boolean; stale?: boolean; supports: number; of: number; contradicting?: number; quotes?: string[] }) => ({
  id, level: o.hypothesis ? "hypothesis" : "pattern", statement, safety: false, recommendation: null, records: null,
  hypothesis: o.hypothesis ? { wouldContradict: "Placeholder: what would contradict it.", test: "Placeholder: how to test it." } : null,
  evidence: (o.quotes ?? []).map((quote, i) => ({ conversationId: CONVERSATION(Number(id.slice(1)) * 10 + i), at: "2026-12-10T10:00:00Z", quote })),
  support: { customers: o.supports, exact: true, of: o.of, contradicting: o.contradicting ?? 0, unrelated: 0, allRuns: 1, allRunsExact: true, timesObserved: 1 },
  window: { from: "2026-11-30", to: "2026-12-14", coverage: 1 }, newestSupportAt: "2026-12-12T10:00:00Z", firstSeenAt: "2026-12-01T10:00:00Z",
  status: o.stale ? "unobserved" : "observed", feedback: null });
const findingsView = (findings: unknown[], run: "completed" | "failed" = "completed") => ({ enabled: true, canRate: true,
  latestRun: { status: run, finishedAt: "2026-12-14T04:30:00Z", window: { from: "2026-11-30", to: "2026-12-14" }, customers: 46 }, findings });
const OBSERVED = [
  finding("f1", "Customers ask for delivery confirmation before they order.", { supports: 4, of: 46, quotes: ["Placeholder words one.", "Placeholder words two."] }),
  finding("f2", "Customers ask which variant fits before ordering a personalised item.", { supports: 3, of: 46, contradicting: 1, quotes: ["Placeholder words three."] }),
  finding("f3", "Customers stop replying after the price of a personalised item.", { stale: true, supports: 3, of: 23, quotes: ["Placeholder words four."] }),
];

const rpc = (totals: number, groups: { key: string; label: string; value: number }[] | null) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z",
  countedUntil: "2026-12-16T12:00:00Z", generatedAt: "2026-12-16T12:00:00Z", totals: [{ currency: null, n: totals, total: totals, value: totals }], pending: null, excluded: null,
  gaps: {}, groups: groups?.map(g => ({ ...g, currency: null, n: g.value, total: g.value })) ?? null, groupCounts: groups ? { "": groups.length } : null });

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset();
  m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: true,
    attention_understanding: true, proactive_actions: true, learning_reflection: true } };
  m.analytics = {};
  m.loadAttention.mockResolvedValue({ items: [{ id: "a1", kind: "unanswered_customer", title: "Klient pa përgjigje", detail: "Pret përgjigje.", href: "/b/biz/inbox/x", action: "Hap",
    evidence: { objectId: "x", since: "2026-12-15T08:00:00Z" } }], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue(findingsView(OBSERVED));
  m.loadLearning.mockResolvedValue({ enabled: false });
});

describe("F-A: main obstacles, facts separated from hypotheses", () => {
  const ask = (n: number) => `What are the ${n} main obstacles customers meet before ordering? Separate verified facts from hypotheses.`;
  /** The complete answer: every finding in prose with its cite and a quote, its class said, the missing part named. */
  const complete = answer((facts, input) => {
    const found = facts.filter(f => f.cite && (f.class === "recurring_observation" || f.class === "hypothesis"));
    const prose = found.map((f, i) => {
      const s = f.values?.support as { customers: number; ofCustomers: number };
      const words = facts.filter(q => q.quoteMarker && q.class === "customer_declared")[i]?.quoteMarker;
      return { id: `p${i}`, type: "prose", text: `${i + 1}. ${f.text} An AI observation, not a verified fact: ${s.customers} of ${s.ofCustomers} customers read [${f.cite}]${words ? ` [${words}]` : ""}.` };
    });
    const missing = { id: "pm", type: "prose", text: "No verified record shows why customers did not order: no hypotheses are stored, and these observations are not causes." };
    const cards = (input.presentation?.datasets ?? []).filter(d => d.id.startsWith("finding_")).map(d => d.id);
    return { message: prose.map(p => p.text).join("\n") + `\n${missing.text}`, presentation: { root: "root", components: [
      { id: "root", type: "stack", direction: "vertical", children: [...prose.flatMap((p, i) => [p.id, ...(cards[i] ? [`s${i}`] : [])]), "pm"] },
      ...prose, ...cards.map((id, i) => ({ id: `s${i}`, type: "metric", data: id, delta: false, adjust: null })), missing] } };
  });

  it("offers every finding with what was found and its AI evidence, and stores the complete answer whole", async () => {
    m.model.mockResolvedValueOnce(search("discovery")).mockImplementationOnce(complete);
    const result = await planRequest(access(), ask(3), []);
    // Deterministic: three findings offered as cards, titled by their statements, marked as AI interpretation.
    const offered = inputOf(1).presentation!.datasets.filter(d => d.id.startsWith("finding_"));
    expect(offered.map(d => d.label)).toEqual(OBSERVED.map(f => `Zbulim nga bisedat · 12 dhjetor 2026: ${f.statement} · klientë që e mbështesin`));
    expect(offered.every(d => d.evidence === "ai_interpretation")).toBe(true);
    // The answer: narrative kept (its prose carries all the message's evidence), every finding cited, numbers grounded.
    const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean };
    expect(surface.narrative).toBe(true);
    for (const f of OBSERVED) expect(result.message).toContain(f.statement);
    expect(result.message).toContain("Nuk u pa në leximin e fundit."); // the stale finding is said as such
    expect(ungroundedNumbers(proseOf(result.blocks).join("\n"), lastInput(), [1, 2, 3])).toEqual([]);
    expect(result.blocks).toContainEqual(expect.objectContaining({ type: "metrics", title: "Burimet" }));
    expect(presentationEvents()).toEqual([expect.objectContaining({ point: "composed" })]);
  });

  it("asks for more findings than exist: offers what exists, never more", async () => {
    m.model.mockResolvedValueOnce(search("discovery")).mockImplementationOnce(complete);
    const result = await planRequest(access(), ask(5), []);
    expect(inputOf(1).presentation!.datasets.filter(d => d.id.startsWith("finding_"))).toHaveLength(3);
    expect(result.blocks!.filter(b => b.type === "surface")).toHaveLength(1);
  });

  it("the production shape (one-sentence prose, the analysis in the message) keeps the message and its sources", async () => {
    m.model.mockResolvedValueOnce(search("discovery")).mockImplementationOnce(answer(facts => {
      const found = facts.filter(f => f.class === "recurring_observation");
      return { message: found.map(f => `${f.text} [${f.cite}]`).join("\n"), presentation: { root: "root", components: [
        { id: "root", type: "stack", direction: "vertical", children: ["p", "s"] },
        { id: "p", type: "prose", text: `Two recurring observations [${found[0].cite}].` }, { id: "s", type: "metric", data: findingSupportId("f1"), delta: false, adjust: null }] } };
    }));
    const result = await planRequest(access(), ask(3), []);
    expect((result.blocks!.find(b => b.type === "surface") as { narrative?: boolean }).narrative).toBeUndefined();
    for (const f of OBSERVED) expect(blockCaption(result.message, result.blocks!)).toContain(f.statement);
    expect(presentationEvents()).toEqual([expect.objectContaining({ point: "composed", reason: "message_kept:2" })]);
  });

  it("partial coverage: a failed discovery run marks every card and the stored text incomplete", async () => {
    m.loadFindings.mockResolvedValue(findingsView(OBSERVED.slice(0, 2), "failed"));
    m.model.mockResolvedValueOnce(search("discovery")).mockImplementationOnce(complete);
    const result = await planRequest(access(), ask(3), []);
    expect(inputOf(1).data!.searchResult!.complete).toBe(false);
    expect(result.message).toContain("Të dhëna të paplota.");
  });

  it("insufficient evidence: discoveries switched off offer nothing to compose, and say so to the model", async () => {
    m.loadFindings.mockResolvedValue({ enabled: false, findings: [] });
    m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(proposal({ action: "clarify", message: "Discoveries are not enabled for this business, so there is no evidence for obstacles." }));
    const result = await planRequest(access(), ask(3), []);
    expect(inputOf(1).data!.searchResult!.status).toBe("switched_off");
    expect(inputOf(1).presentation).toBeUndefined();
    expect(result.blocks?.some(b => b.type === "surface") ?? false).toBe(false);
  });
});

describe("F-B: how customer questions relate to the best-selling products", () => {
  beforeEach(() => {
    m.analytics["questions.customers"] = rpc(5, [{ key: "q1", label: "Placeholder question about delivery", value: 3 }, { key: "q2", label: "Placeholder question about sizes", value: 2 }]);
    m.analytics["items.units"] = rpc(75, [{ key: PRODUCT(1), label: "Product A", value: 61 }, { key: PRODUCT(2), label: "Product B", value: 14 }]);
  });
  const reads = () => m.model.mockResolvedValueOnce(search("analytics", { metric: "questions.customers", period: "this_month", group_by: "question" }))
    .mockResolvedValueOnce(search("analytics", { metric: "items.units", period: "this_month", group_by: "product" }));

  it("tells the model, from the metric contract, that questions are not linked to products", async () => {
    reads().mockImplementationOnce(answer(facts => ({ message: `Questions are recorded per question, not per product, so how they relate to sales cannot be established from the records. Customers asked 5 unanswered questions [${facts[0].cite}]; Product A had 61 units ordered [${facts[1].cite}].` })));
    const result = await planRequest(access(), "How do customer questions relate to my best-selling products?", []);
    const metrics = inputOf(0).readers!.find(r => r.kind === "analytics")!.metrics!;
    expect(metrics["questions.customers"].about).toContain("Not linked to a product or an order");
    expect(metrics["questions.customers"].groupBy).not.toContain("product");
    expect(metrics["items.units"].groupBy).toContain("product");
    expect(metrics["products.referenced"].groupBy).toContain("product"); // the legitimate alternative, by product
    // The complete answer passes the number check; an invented relationship does not.
    expect(ungroundedNumbers(result.message.split("\n\n")[0], lastInput())).toEqual([]);
    expect(ungroundedNumbers("Questions explain 80% of sales; each question costs 3 orders.", lastInput())).toEqual(["80"]);
  });

  it("an unavailable metric is said as not recorded, never offered as data", async () => {
    m.model.mockResolvedValueOnce(search("analytics", { metric: "payments.collected", period: "this_month" }))
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "Payments collected are not recorded." }));
    await planRequest(access(), "How much money did we collect?", []);
    expect(inputOf(1).data!.searchResult!.status).toBe("not_recorded");
    expect(inputOf(1).presentation).toBeUndefined();
  });
});

describe("F-C: a seven-day plan with evidence, priority and a measurable outcome", () => {
  // The model's input carries the clock (read times); the number check treats every digit run in it as evidence, so an
  // unpinned clock at minute or second 37 grounded the proposed target "37" and the check flaked. Only Date is faked.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); });
  const plan = (facts: NonNullable<Result["facts"]>) => Array.from({ length: 7 }, (_, d) => {
    const f = facts.filter(x => x.cite)[d % facts.filter(x => x.cite).length];
    return `Day ${d + 1} — priority ${d < 3 ? "high" : "medium"}: act on "${f.text?.slice(0, 60) ?? "the reading"}" [${f.cite}]. Outcome: ${METRICS["orders.count"].label} over the next 7 days; target 37 more orders (a proposal, not an observed value).`;
  });
  const reads = () => {
    m.analytics["orders.count"] = rpc(57, null);
    return m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(search("follow_up"))
      .mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }));
  };

  it("reads at most three sources, and a plan written in the message within its bound is stored whole", async () => {
    reads().mockImplementationOnce(answer(facts => ({ message: plan(facts).join("\n") })));
    const result = await planRequest(access(), "Prepare a concrete seven-day plan to raise sales, with evidence, priority and how we measure each action.", []);
    expect(MAX_SEARCHES).toBe(3);
    expect(m.model).toHaveBeenCalledTimes(4);
    for (const line of plan(inputOf(3).data!.earlierSearchResults!.concat(inputOf(3).data!.searchResult!).flatMap(r => r.facts ?? []))) expect(result.message).toContain(line.split(" [")[0]);
    // Proposed numbers (days, the target) are declared; nothing else is unsupported.
    expect(ungroundedNumbers(result.message.split("\n\nBurimet")[0], lastInput(), [1, 2, 3, 4, 5, 6, 7, 37])).toEqual([]);
    // Undeclared, the target is flagged: an observed and a proposed number are not confused. (Limit of a format check:
    // a small number that also occurs inside a date of the evidence would pass; see the implementation report.)
    expect(ungroundedNumbers(result.message.split("\n\nBurimet")[0], lastInput(), [1, 2, 3, 4, 5, 6, 7])).toEqual(expect.arrayContaining(["37"]));
  });

  const words = { day: (d: number) => `Day ${d} `, priority: "priority", outcome: "Outcome:" };
  const keys = Object.keys(METRICS);

  it("the complete deliverable: seven days, each with a priority, resolved evidence and an outcome named by its label", async () => {
    reads().mockImplementationOnce(answer(facts => ({ message: plan(facts).join("\n") })));
    const result = await planRequest(access(), "Prepare a concrete seven-day plan to raise sales, with evidence, priority and how we measure each action.", []);
    const shown = blockCaption(result.message, result.blocks ?? []);
    expect(planGaps(shown, 7, words)).toEqual([]);
    expect(rawMetricKeys(shown, keys)).toEqual([]);
    // The degraded answers fail the same checks: the production narrative (no plan) and outcomes named by key.
    const production = "Baseline for 1–16 December: 78 units ordered. Compare orders.count, items.units, products.requested and products.presented.";
    expect(planGaps(production, 7, words)).toHaveLength(7);
    expect(rawMetricKeys(production, keys)).toEqual(["orders.count", "items.units", "products.presented", "products.requested"]);
  });

  it("the planner is told what a plan reads and how outcomes are named, and the catalog carries each metric's label", async () => {
    reads().mockImplementationOnce(answer(facts => ({ message: plan(facts).join("\n") })));
    await planRequest(access(), "Prepare a concrete seven-day plan to raise sales.", []);
    const instructions = String(m.model.mock.calls[0][0].instructions);
    expect(instructions).toContain("a plan or recommendations also reads what its actions rest on");
    expect(instructions).toContain("only what the objective needs, within searchesLeft");
    expect(instructions).toContain("promise customers a delivery time, price or availability only as the configuration or records read support it");
    expect(instructions).toContain("never with their keys or codes");
    const metrics = inputOf(0).readers!.find(r => r.kind === "analytics")!.metrics!;
    expect(metrics["orders.count"]).toMatchObject({ label: METRICS["orders.count"].label });
    expect(metrics["payments.collected"]).toMatchObject({ label: METRICS["payments.collected"].label, unavailable: "not_recorded" });
    expect(MAX_SEARCHES).toBe(3); // the budget is unchanged
  });

  it("production shape (replaced:3998:351): one source read, a thin narrative over a long uncited plan; the plan stays the answer", async () => {
    m.analytics["orders.count"] = rpc(59, null);
    const long = (facts: NonNullable<Result["facts"]>) => { void facts; const lines = Array.from({ length: 7 }, (_, d) =>
      `Day ${d + 1} — priority ${d < 3 ? "high" : "medium"}: an action. Outcome: ${METRICS["orders.count"].label}.`).join("\n");
      return (lines + "\nDetails:").padEnd(3997, " Detail of the action and why it comes first.") + "."; };
    m.model.mockResolvedValueOnce(search("analytics", { metric: "orders.count", period: "this_month" }))
      .mockImplementationOnce(answer((facts, input) => ({ message: long(facts), presentation: { root: "root", components: [
        { id: "root", type: "stack", direction: "vertical", children: ["intro", "total", "closing"] },
        { id: "intro", type: "prose", text: "Baseline for the period: the orders placed so far. A baseline for comparison, not proof of causation." },
        { id: "total", type: "metric", data: input.presentation!.datasets[0].id, delta: false, adjust: null },
        { id: "closing", type: "prose", text: "Compare the orders at the end of the week." }] } })));
    const result = await planRequest(access(), "Prepare a concrete seven-day plan to raise sales, with evidence, priority and how we measure each action.", []);
    expect(m.model).toHaveBeenCalledTimes(2); // no extra model call to compare meaning
    const [event] = presentationEvents();
    expect(event.reason).toMatch(/^message_longer:3998:\d+$/);
    const shown = blockCaption(result.message, result.blocks ?? []);
    expect(shown).toHaveLength(3998); // whole, never cut
    expect(planGaps(shown, 7, { ...words, outcome: "Outcome:" }).filter(g => g.startsWith("day_") || g.startsWith("priority_") || g.startsWith("outcome_"))).toEqual([]);
    // What the scripted plan lacks is still visible to the checks: it cited nothing, so every day lacks evidence.
    expect(planGaps(shown, 7, words).filter(g => g.startsWith("evidence_"))).toHaveLength(7);
  });

  it("a message over 3,998 is refused once with its exact limit and repaired: one extra model call, as today", async () => {
    reads().mockImplementationOnce(answer(facts => ({ message: plan(facts).join("\n").padEnd(4100, " More detail.") })))
      .mockImplementationOnce(answer(facts => ({ message: plan(facts).join("\n") })));
    const result = await planRequest(access(), "Prepare a concrete seven-day plan to raise sales.", []);
    expect(m.model).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(inputOf(4))).toContain("message_too_long");
    expect(result.message.length).toBeLessThanOrEqual(12000);
  });
});

describe("F-D: concrete explanations of two discoveries (the case that worked)", () => {
  const explain = (lead: string) => answer((facts, input) => {
    const found = facts.filter(f => f.class === "recurring_observation").slice(0, 2);
    const quotes = facts.filter(f => f.quoteMarker);
    const prose = found.map((f, i) => ({ id: `p${i}`, type: "prose", text: `${lead} ${f.text} [${f.cite}] ${quotes.filter((_, j) => j % 2 === i).map(q => `[${q.quoteMarker}]`).join(" ")}` }));
    const cards = (input.presentation?.datasets ?? []).filter(d => d.id.startsWith("finding_")).slice(0, 2).map(d => d.id);
    return { message: prose.map(p => p.text).join("\n"), presentation: { root: "root", components: [
      { id: "root", type: "stack", direction: "vertical", children: prose.flatMap((p, i) => [p.id, `s${i}`]) },
      ...prose, ...cards.map((id, i) => ({ id: `s${i}`, type: "metric", data: id, delta: false, adjust: null }))] } };
  });

  it.each([["Albanian", "Vëzhgim nga bisedat:"], ["English", "Observation from conversations:"]])("%s: prose carries every quote and source; the narrative replaces the message", async (_, lead) => {
    m.model.mockResolvedValueOnce(search("discovery")).mockImplementationOnce(explain(lead));
    const result = await planRequest(access(), "Explain the two discoveries concretely: what did customers say and what supports each?", []);
    const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean };
    expect(surface.narrative).toBe(true);
    for (const words of ["Placeholder words one.", "Placeholder words two.", "Placeholder words three.", "Placeholder words four."]) expect(result.message).toContain(`“${words}”`);
    expect(markersIn(result.message)).toEqual([]); // every marker resolved by the server, none fabricated
    expect(presentationEvents()).toEqual([expect.objectContaining({ point: "composed" })]);
    expect(m.writes).toEqual([]);
  });
});

/**
 * Advice versus agent configuration (production, 16 December, request 606458fd): the exact seven-day request was
 * answered with an agent-capability plan, its three reads discarded. The choice of action is the model's; what these
 * fixtures prove is the server side of each choice, and that the planner is told the boundary. Whether the real model
 * now chooses the answer for this request needs a real-model evaluation (not run: paid).
 */
describe("advice, configuration and ambiguity stay apart", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T23:26:12Z")); });
  afterEach(() => { vi.useRealTimers(); });
  const PRODUCTION = "Më përgatit një plan konkret për shtatë ditët e ardhshme për të rritur shitjet. Për çdo veprim më trego evidencën, prioritetin dhe si do ta matim rezultatin.";
  const ENGLISH = "Prepare a concrete plan for the next seven days to grow sales. For each action show me the evidence, the priority and how we will measure the result.";
  const reads = () => m.model.mockResolvedValueOnce(search("discovery")).mockResolvedValueOnce(search("follow_up"));
  const advice = (facts: NonNullable<Result["facts"]>) => {
    const cited = facts.filter(f => f.cite);
    return Array.from({ length: 7 }, (_, d) => `Dita ${d + 1} — prioritet ${d < 3 ? "i lartë" : "mesatar"}: veprim mbi "${cited[d % cited.length].text?.slice(0, 40) ?? "leximin"}" [${cited[d % cited.length].cite}]. Matja: porositë e 7 ditëve.`).join("\n");
  };
  const agentPlan = (keys: string[]) => proposal({ action: "automation_plan", message: "Gjithçka u aktivizua.",
    automation: { requestedBehaviors: keys.map(key => ({ description: `Sjellje e agjentit: ${key}`, capabilityKeys: [key] })), assumptions: [], clarificationQuestions: [] } });

  it.each([["the exact production request", PRODUCTION], ["the same request in English", ENGLISH]])("%s, answered as advice, keeps its evidence and its plan", async (_name, text) => {
    reads().mockImplementationOnce(answer(facts => ({ message: advice(facts) })));
    const result = await planRequest(access(), text, []);
    expect(result.actionPlan).toBeUndefined();
    expect(result.token).toBeUndefined();
    expect(result.message).toContain("Dita 7 — prioritet mesatar");
    // Each day's cited reading resolved to a numbered source, none left as a raw marker.
    expect(markersIn(result.message)).toEqual([]);
    expect(result.message).toMatch(/\[\d+\]/);
    expect(m.writes).toEqual([]);
  });

  it("the production misroute: the same request planned as agent behaviour is read-only and never claims activation", async () => {
    reads().mockResolvedValueOnce(agentPlan(["knowledge.answer", "staff.handoff", "order.create"]));
    const result = await planRequest(access(), PRODUCTION, []);
    expect(result.actionPlan?.steps.map(s => s.requiredCapability)).toEqual(["knowledge.answer", "staff.handoff", "order.create"]);
    expect(result.message).not.toContain("aktivizua.");
    expect(result.token).toBeUndefined();
    expect(m.writes).toEqual([]);
  });

  it.each([
    ["Albanian", "Planifiko si duhet të sillet agjenti me klientët: t'u përgjigjet pyetjeve për produktet dhe t'ia kalojë bisedën stafit kur kërkojnë njeri."],
    ["English", "Plan how the customer agent should behave: answer product questions from the catalog and hand the conversation to staff when a customer asks for a person."],
  ])("an explicit request to plan the customer agent (%s) still gets the agent plan, nothing saved", async (_language, text) => {
    m.model.mockResolvedValueOnce(agentPlan(["product.search", "staff.handoff"]));
    const result = await planRequest(access(), text, []);
    expect(result.actionPlan?.steps.map(s => s.requiredCapability)).toEqual(["product.search", "staff.handoff"]);
    expect(result.actionPlan?.request).toBe(text);
    expect(m.writes).toEqual([]);
  });

  it("an ambiguous request is asked about, with nothing planned or saved", async () => {
    m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Do ta përgatis si këshillë për ty, apo si sjellje që agjenti ta ndjekë me klientët?",
      choices: ["Këshillë për mua", "Sjellje e agjentit"] }));
    const result = await planRequest(access(), "Bëj një plan për klientët që pyesin për dërgesën.", []);
    expect(result.choices).toEqual(["Këshillë për mua", "Sjellje e agjentit"]);
    expect(result.actionPlan).toBeUndefined();
    expect(m.writes).toEqual([]);
  });

  it("the planner is told the boundary, the business's own clock and how to ground a reference to an earlier plan", async () => {
    m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Në rregull." }));
    await planRequest(access(), PRODUCTION, []);
    const call = m.model.mock.calls[0][0];
    const instructions = String(call.instructions);
    expect(instructions).toContain("never by the words plan, prepare, improve or sales");
    expect(instructions).toContain("is an answer, action clarify, resting on the evidence read");
    expect(instructions).toContain("never attribute other recommendations to it");
    // 23:26 UTC on the 16th is 00:26 on the 17th in the business's zone: the day the analytics count to.
    expect(JSON.parse(call.input).now).toEqual({ local: "2026-12-17T00:26", date: "2026-12-17", weekday: 4, timezone: "Europe/Tirane", offset: "+01:00", utc: "2026-12-16T23:26:12Z" });
  });

  it("a business in another zone gets its own date, whatever zone the bookings use", async () => {
    m.tables.businesses = { ...(m.tables.businesses as object), timezone: "America/New_York" };
    m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Në rregull." }));
    await planRequest(access(), ENGLISH, []);
    expect(JSON.parse(m.model.mock.calls[0][0].input).now).toMatchObject({ date: "2026-12-16", local: "2026-12-16T18:26", timezone: "America/New_York", offset: "-05:00" });
  });
});
