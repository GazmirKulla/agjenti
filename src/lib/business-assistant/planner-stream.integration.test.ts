import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * T0, text delta streaming foundation (planner-stream.ts) on the real planner path (the harness of
 * read-data.integration.test.ts: readProposal, the readers, composition, citations, repairs and finish are the real
 * code; the model, the database and the analytics function are stand-ins). Each case runs the same scripted turn with
 * the planner's request received as JSON (today) and as a stream: everything the turn produces must be the same.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const m = vi.hoisted(() => ({
  model: vi.fn(), events: vi.fn(), cut: null as null | "no_terminal" | "error_event", writes: [] as string[], tables: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>,
  loadAttention: vi.fn(), loadFindings: vi.fn(), loadLearning: vi.fn(),
}));
/** The provider stand-in: the scripted response as today, or, for a streamed request, the same response as stream events. */
vi.mock("openai", async original => ({ ...await original<typeof import("openai")>(), default: class {
  timeout = 45_000;
  responses = { create: (req: { stream?: boolean }) => req.stream ? Promise.resolve(m.model(req)).then(asEvents) : m.model(req) };
} }));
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


/** A scripted response as the provider streams it: deltas of its text, then its terminal event carrying it whole. */
function asEvents(scripted: { status: string; output_text: string; usage: unknown; model?: string }) {
  const text = scripted.output_text ?? "";
  const response = { id: "r", model: scripted.model, status: scripted.status, usage: scripted.usage,
    output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }] };
  const cut = m.cut;
  return (async function* () {
    for (let i = 0; i < text.length; i += 5) yield { type: "response.output_text.delta", delta: text.slice(i, i + 5) };
    if (cut === "error_event") { yield { type: "error", code: "server_error", message: "x" }; return; }
    if (cut === "no_terminal") return;
    yield { type: `response.${scripted.status === "completed" ? "completed" : scripted.status}`, response };
  })();
}

import { APIConnectionError } from "openai";
import { planRequest } from "./service";
import type { Access } from "./ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
const accessWith = (plannerStream: boolean): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal",
  session: { slug: "biz", request, ...(plannerStream ? { plannerStream } : {}) } });
const proposal = (fields: Record<string, unknown>, status = "completed") => ({ status, output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 2 } } });
const search = (kind: string, args: Record<string, string> = {}) => proposal({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const composeFirst = async (req: { input: string }) => {
  const input = JSON.parse(req.input) as { presentation: { datasets: { id: string }[] } };
  return proposal({ action: "clarify", message: "Porositë këtë muaj janë 57.",
    presentation: { root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["m"] }, { id: "m", type: "metric", data: input.presentation.datasets[0].id, delta: false }] } });
};
const rpc = (totals: number) => ({ timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00Z", countedUntil: "2026-12-16T12:00:00Z", generatedAt: "2026-12-16T12:00:00Z",
  totals: [{ currency: null, n: totals, total: totals, value: totals }], pending: null, excluded: null, gaps: {}, groups: null, groupCounts: null });
const orders = () => search("analytics", { metric: "orders.count", period: "this_month" });
/** Every model request as sent, without the wall clock and the transport flag. */
const sent = () => m.model.mock.calls.map(([req]) => { const { stream: _s, input, ...rest } = req; void _s; const { now: _now, ...data } = JSON.parse(input); void _now; return { ...rest, input: data }; });

/** One scripted turn; `plannerStream` decides only how the planner's request is received. */
async function turn(script: () => void, plannerStream: boolean, cut: typeof m.cut = null) {
  m.model.mockReset(); m.events.mockClear(); m.cut = cut;
  script();
  const logs: Record<string, unknown>[] = [];
  const info = vi.spyOn(console, "info").mockImplementation((tag: unknown, line: unknown) => { if (tag === "[assistant.planning]") logs.push(JSON.parse(String(line))); });
  let result: Awaited<ReturnType<typeof planRequest>> | undefined, error: unknown;
  try { result = await planRequest(accessWith(plannerStream), "Si shkuan porositë këtë muaj?", []); } catch (e) { error = e; }
  info.mockRestore();
  const log = logs.at(-1) ?? {};
  return { result, error, sent: sent(), streamFlags: m.model.mock.calls.map(([req]) => req.stream ?? false), log,
    events: m.events.mock.calls.flat(2).map((e: { capability?: string; point?: string; reason?: string }) => [e.capability, e.point, e.reason]) };
}
/** The planning log without the per-call wall times and the stream record, which differ by transport. */
const comparable = (log: Record<string, unknown>) => {
  const { ms: _ms, stream: _stream, calls, ...rest } = log; void _ms; void _stream;
  return { ...rest, calls: (calls as unknown[][] | undefined)?.map(([attempt, , ...more]) => [attempt, ...more]) };
};
const errorOf = (e: unknown) => e instanceof Error ? { name: e.name, message: e.message, kind: (e as { failureKind?: unknown }).failureKind } : e;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = { businesses: { product_fields: [], timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, attention_findings: false,
    attention_understanding: true, proactive_actions: true, learning_reflection: false } };
  m.analytics = { "orders.count": rpc(57) };
  m.loadAttention.mockResolvedValue({ items: [], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: false });
  m.loadLearning.mockResolvedValue({ enabled: false });
});
afterEach(() => { m.cut = null; });

describe("the same turn, received as JSON or as a stream", () => {
  const cases: [string, () => void][] = [
    ["a read, then a composed answer", () => m.model.mockResolvedValueOnce(orders()).mockImplementationOnce(composeFirst)],
    ["a text answer without reading", () => m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Si mund të ndihmoj?" }))],
    ["unreadable output (a model contract failure, no retry)", () => m.model
      .mockResolvedValueOnce({ status: "completed", output_text: "{ not json", usage: { input_tokens: 3, output_tokens: 1 }, model: "gpt-x" })],
    ["a proposal over its limit repaired, then answered (repair and retry semantics)", () => m.model
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "x".repeat(20000) }))
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "Porositë janë 57." }))],
    ["an escaped line break repaired (the original answer kept on failure)", () => m.model
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "Rreshti një.\\nRreshti dy.\\nRreshti tre." }))
      .mockResolvedValueOnce(proposal({ action: "clarify", message: "Rreshti një.\nRreshti dy.\nRreshti tre." }))],
    ["an incomplete provider response", () => m.model.mockResolvedValueOnce({ ...proposal({ action: "clarify", message: "Porosi" }), status: "incomplete" })],
    ["a failed provider response", () => m.model.mockResolvedValueOnce({ ...proposal({}), output_text: "", status: "failed" })],
    ["a provider error before any output", () => m.model.mockRejectedValueOnce(Object.assign(new Error("Server error"), { status: 500 }))],
  ];
  for (const [name, script] of cases) it(name, async () => {
    const json = await turn(script, false), streamed = await turn(script, true);
    // A real turn reached the planner: at least one provider request and a planning record on both paths.
    expect(json.sent.length).toBeGreaterThan(0);
    expect(json.log.modelStarted).toBeGreaterThan(0);
    if (name.includes("repaired")) expect(json.log.modelStarted).toBe(2);
    expect(json.streamFlags.every(flag => !flag)).toBe(true);
    // Every request that reached the provider streamed, and no request was added: the same bytes apart from `stream`.
    expect(streamed.streamFlags.every(Boolean)).toBe(true);
    expect(streamed.sent).toEqual(json.sent);
    expect(streamed.result).toEqual(json.result);
    expect(errorOf(streamed.error)).toEqual(errorOf(json.error));
    // Usage, per call and in total, attempts, repairs, failure codes and tracking: the same.
    expect(comparable(streamed.log)).toEqual(comparable(json.log));
    expect(streamed.events).toEqual(json.events);
    expect(json.log.stream).toBeUndefined();
    expect(m.writes).toEqual([]);
  });

  it("records, per streamed call, the first answer character (answers only), the first delta and that the deltas equal the text", async () => {
    const streamed = await turn(() => m.model.mockResolvedValueOnce(orders()).mockImplementationOnce(composeFirst), true);
    const records = streamed.log.stream as [number | null, number | null, number, boolean][];
    expect(records).toHaveLength(2);
    expect(records[0][0]).toBeNull(); // a search carries an empty message
    expect(records[1][0]).toEqual(expect.any(Number));
    expect(records.every(r => r[3] === true && r[2] > 0)).toBe(true);
  });
});

describe("a stream that breaks fails as a broken connection or provider error does today", () => {
  it("no terminal event: the same failure as a lost connection on the JSON path", async () => {
    const json = await turn(() => m.model.mockRejectedValueOnce(new APIConnectionError({ message: "x" })), false);
    const streamed = await turn(() => m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Porosi" })), true, "no_terminal");
    expect(errorOf(streamed.error)).toEqual(errorOf(json.error));
    expect((streamed.log as { failure?: string }).failure).toBe((json.log as { failure?: string }).failure);
    expect(streamed.result).toBeUndefined();
  });
  it("an error event: a provider failure, nothing answered", async () => {
    const streamed = await turn(() => m.model.mockResolvedValueOnce(proposal({ action: "clarify", message: "Porosi" })), true, "error_event");
    expect(streamed.result).toBeUndefined();
    expect(streamed.log).toMatchObject({ failure: "model_call_failed:provider_stream_error", failureKind: "provider" });
  });
});
