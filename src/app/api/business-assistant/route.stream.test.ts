/**
 * Phase 5A server tests. M1 (stream) is implemented: its tests run through the real route, request.ts and persistence.ts
 * against an in-memory write_assistant_conversation (the same contract as streaming-durability.baseline.test.ts). The
 * planner is mocked; it enters its phases through the request's own TurnTiming, as service.ts does with `timed()`.
 * No model, no network. The M2 (Stop) tests stay `todo`: none may be deleted or weakened, only made real.
 * Contract: docs/research/progressive-streaming-m0-contract.md. Fixtures: src/lib/business-assistant/stream.fixture.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnPhase, TurnTiming } from "@/lib/business-assistant/turn-timing";

const m = vi.hoisted(() => ({
  plan: vi.fn(),
  charge: vi.fn<(business: string, conversation: string, request: string) => Promise<boolean>>(),
  available: 100,
  counted: new Set<string>(),
  composed: vi.fn(async () => true),
  chart: vi.fn(async (): Promise<unknown> => null),
  user: vi.fn(async (): Promise<unknown> => ({ id: "user" })),
  membership: vi.fn(),
  events: vi.fn<(events: unknown[]) => Promise<void>>(async () => undefined),
  after: vi.fn(),
  usageBusiness: [] as unknown[],
}));
vi.mock("@/lib/business-assistant/service", () => ({
  planRequest: m.plan, executeTicket: vi.fn(), openTicket: vi.fn(), prepareBookingSelection: vi.fn(), loadSelectedContext: vi.fn(),
}));
vi.mock("@/lib/billing/service", () => ({ loadBillingUsage: async () => ({ available: m.available }), consumeAssistantMessage: vi.fn(async () => true), consumeAssistantReply: m.charge }));
vi.mock("@/lib/onboarding/assistant-chat", () => ({ onboardingTurn: async () => null, remindOnboarding: async (_a: unknown, _c: unknown, result: unknown) => result }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ composedAnswersOn: m.composed }));
vi.mock("@/lib/business-assistant/materials", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/business-assistant/materials")>(), resolveMaterials: async () => [],
}));
vi.mock("@/lib/business-assistant/request-relation", () => ({ isIndependentRequest: async () => false }));
vi.mock("@/lib/business-assistant/report-chart", () => ({ reportChartQuestion: m.chart, orderChartReply: vi.fn() }));
vi.mock("@/lib/business-assistant/briefing-intent", () => ({ briefingQuestion: async () => null }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: vi.fn(async () => null) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: vi.fn(async () => undefined) }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: m.after }));
vi.mock("@/lib/mobile/notifications", () => ({ deliverMobileNotifications: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/request", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/auth/request")>(), getRequestUser: m.user,
  // The mobile app's token-bound client reads the same in-memory conversation as the cookie client.
  bearerClient: () => ({ from }),
}));
vi.mock("@/lib/tenant/access", async () => {
  const { attributeAiUsage } = await import("@/lib/ai/usage");
  return { requireBusinessAccess: async (...args: unknown[]) => {
    const membership = await m.membership(...args);
    if (membership) attributeAiUsage(membership.business.id);
    return membership;
  } };
});
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: async () => ({ enabledModules: ["products"] }) }));
vi.mock("@/lib/onboarding/audio-upload", () => ({ readAudioForm: async () => ({ file: new Blob(["x"]) }) }));
vi.mock("@/lib/business-intelligence/transcription", () => ({ transcribeAudio: async () => "teksti" }));

/** In-memory write_assistant_conversation: begin/finish/fail, request-id idempotency, revision check, pending lock. */
type Message = { seq: number; request_id: string; role: "user" | "assistant"; kind: string; content: string };
const store = vi.hoisted(() => ({
  conversation: { id: "", revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null as string | null, message_seq: 0 },
  messages: [] as Message[],
  failFinish: false,
}));
const rpc = vi.fn(async (_name: string, args: { p_operation: string; p_revision: number | null; p_request: string; p_payload: { content?: string; outcome?: unknown } }) => {
  const c = store.conversation;
  if (args.p_operation === "begin") {
    if (store.messages.some(x => x.request_id === args.p_request && x.role === "user")) return { data: { duplicate: true, conversation: c }, error: null };
    if (c.revision !== args.p_revision) return { data: null, error: { message: "migo_revision_conflict" } };
    if (c.pending_request) return { data: null, error: { message: "migo_busy" } };
    store.messages.push({ seq: ++c.message_seq, request_id: args.p_request, role: "user", kind: "user", content: args.p_payload.content ?? "" });
    c.pending_request = args.p_request;
    c.revision++;
    return { data: { ...c }, error: null };
  }
  if (c.pending_request !== args.p_request) return { data: null, error: { message: "migo_request_conflict" } };
  if (args.p_operation === "finish" && store.failFinish) return { data: null, error: { message: "storage down" } };
  store.messages.push({ seq: ++c.message_seq, request_id: args.p_request, role: "assistant",
    kind: args.p_operation === "fail" ? "interrupted" : args.p_payload.outcome ? "backend_outcome" : "normal", content: args.p_payload.content ?? "" });
  c.pending_request = null;
  c.revision++;
  return { data: { ...c }, error: null };
});
function from(table: string) {
  const filters: Record<string, unknown> = {};
  const result = () => {
    if (table === "assistant_conversations") return { data: { ...store.conversation }, error: null };
    if (table === "assistant_plan_snapshots") return { data: null, error: null };
    const rows = store.messages.filter(x => Object.entries(filters).every(([k, v]) => (x as Record<string, unknown>)[k] === v));
    return { data: rows, error: null };
  };
  const query = {
    select: () => query, order: () => query, limit: () => query, lt: () => query,
    eq: (key: string, value: unknown) => { if (!["conversation_id", "id", "business_id", "owner_user_id", "revision"].includes(key)) filters[key] = value; return query; },
    maybeSingle: async () => { const { data } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error: null }; },
    then: (ok: (value: unknown) => unknown, fail?: (error: unknown) => unknown) => Promise.resolve(result()).then(value => ({ ...value, data: Array.isArray(value.data) ? [...value.data].reverse() : value.data })).then(ok, fail),
  };
  return query;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc, from }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ from }) }));

import { POST } from "./route";
import { aiUsageBusiness } from "@/lib/ai/usage";
import { AssistantError } from "@/lib/business-assistant/model";
import { answerAssistantRequest } from "@/lib/business-assistant/request";
import { observedTiming } from "@/lib/business-assistant/stream-status";
import { createStreamDecoder, HEARTBEAT_MS, isTerminal, type StreamEvent } from "@/lib/business-assistant/stream-protocol";
import { DONE_BODIES, TERMINAL_ONLY_KEYS } from "@/lib/business-assistant/stream.fixture";

const conversationId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const URL_ = "https://example.com/api/business-assistant?slug=demo";
const STREAM = "text/event-stream";
type Planned = { access: { session: { timing: TurnTiming } } };

const plan = (extra: Record<string, unknown> = {}) => ({ mode: "plan", text: "Sa porosi kam sot?", conversationId, requestId, revision: store.conversation.revision, ...extra });
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request(URL_, {
  method: "POST", headers: { origin: "https://example.com", "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
}));
const streamed = (body: unknown, headers: Record<string, string> = {}) => post(body, { accept: `${STREAM}, application/json`, ...headers });

async function read(response: Response) {
  const decoder = createStreamDecoder();
  const raw = await response.text();
  const events = decoder.push(raw);
  return { raw, events, end: decoder.end(), stages: events.flatMap(e => e.type === "status" ? [e.stage] : []) };
}
const terminalOf = (events: StreamEvent[]) => events.find(isTerminal);
/** A planner that enters the given phases through the request's timing, as service.ts does, then answers. */
function planner(phases: TurnPhase[], answer: unknown = { message: "Sot ke 3 porosi." }, failAt?: TurnPhase, error: unknown = new AssistantError("Kërkesa nuk u analizua. Provo përsëri ose jep më shumë hollësi.")) {
  return async (access: Planned["access"]) => {
    for (const phase of phases) await access.session.timing.measure(phase, async () => { if (phase === failAt) throw error; });
    return typeof answer === "function" ? answer() : answer;
  };
}
/** Runs the same turn twice from the same starting state: as JSON (stream off) and as a stream; returns both. */
async function both(setup: () => void, body: () => unknown = () => plan(), prepare?: () => Promise<void>) {
  const run = async (mode: "json" | "stream") => {
    reset(); setup(); if (prepare) await prepare();
    process.env.ASSISTANT_STREAM = mode === "stream" ? "on" : "off";
    const response = await (mode === "stream" ? streamed(body()) : post(body()));
    return { response, messages: () => store.messages.map(({ role, kind, content }) => ({ role, kind, content })) };
  };
  const json = await run("json");
  const jsonBody = { status: json.response.status, body: await json.response.json(), messages: json.messages() };
  const stream = await run("stream");
  const parsed = await read(stream.response);
  return { json: jsonBody, stream: { response: stream.response, ...parsed, messages: stream.messages() } };
}

function reset() {
  vi.clearAllMocks();
  store.conversation = { id: conversationId, revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null, message_seq: 0 };
  store.messages = [];
  store.failFinish = false;
  m.available = 100;
  m.counted.clear();
  m.usageBusiness = [];
  m.composed.mockResolvedValue(true);
  m.chart.mockResolvedValue(null);
  m.user.mockResolvedValue({ id: "user" });
  m.membership.mockResolvedValue({ admin: false, business: { id: "business", catalog_source: "internal" } });
  m.plan.mockImplementation(planner(["context", "planner_model"]));
  m.charge.mockImplementation(async (_business, conversation, request) => {
    const stored = store.messages.some(row => row.request_id === request && row.role === "assistant" && row.kind !== "interrupted");
    if (stored) m.counted.add(`${conversation}:${request}`);
    return stored;
  });
}
const previous = process.env.ASSISTANT_STREAM;
let timingLines: unknown[][] = [];
beforeEach(() => {
  reset();
  process.env.ASSISTANT_STREAM = "on";
  timingLines = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => { if (args[0] === "[assistant.timing]") timingLines.push(args); });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (previous === undefined) delete process.env.ASSISTANT_STREAM; else process.env.ASSISTANT_STREAM = previous;
});
const timingLine = (index = 0) => JSON.parse(String(timingLines[index]?.[1]));
const streamEvents = () => m.events.mock.calls.flatMap(call => call[0] as { capability: string; point: string; reason?: string }[]).filter(e => e.capability === "assistant.stream");

describe("M1 · legacy JSON stays byte-identical", () => {
  it("T-JSON-1 with ASSISTANT_STREAM on and no Accept header: status and body equal today's for answered, clarify, error, 409 and recovered turns", async () => {
    const turns: [string, () => void, (() => Promise<void>)?][] = [
      ["answered", () => undefined],
      ["clarify", () => { m.plan.mockImplementation(planner(["context"], { message: "Për cilën periudhë?", clarifying: true, choices: ["Këtë javë", "Këtë muaj"] })); }],
      ["error", () => { m.plan.mockImplementation(planner(["context", "planner_model"], null, "planner_model")); }],
      ["409", () => undefined, async () => { store.messages.push({ seq: 1, request_id: requestId, role: "user", kind: "user", content: "x" }); store.conversation.pending_request = requestId; }],
      ["recovered", () => undefined, async () => { process.env.ASSISTANT_STREAM = "off"; await (await post(plan())).text(); }],
    ];
    for (const [name, setup, prepare] of turns) {
      const answers: { status: number; type: string | null; text: string }[] = [];
      for (const setting of ["off", "on"]) {
        reset(); setup(); if (prepare) await prepare();
        process.env.ASSISTANT_STREAM = setting;
        const response = await post(plan({ revision: name === "recovered" ? 0 : store.conversation.revision }));
        answers.push({ status: response.status, type: response.headers.get("content-type"), text: await response.text() });
      }
      expect(answers[1], name).toEqual(answers[0]);
      expect(answers[1].type, name).toMatch(/^application\/json/);
      // Each case really is that kind of turn.
      const expected = { answered: [200, "Sot ke 3 porosi."], clarify: [200, "\"clarifying\":true"], error: [400, "Kërkesa nuk u analizua"], "409": [409, "error"], recovered: [200, "\"recovered\":true"] }[name]!;
      expect([answers[0].status, answers[0].text.includes(String(expected[1]))], name).toEqual([expected[0], true]);
    }
  });

  it("T-JSON-2 confirm, workflow_test, stop and multipart audio with Accept: text/event-stream answer JSON through today's code path", async () => {
    for (const body of [{ mode: "confirm", token: "t", conversationId, requestId, revision: 0 }, { mode: "workflow_test", graph: {} }, { mode: "stop", requestId }]) {
      const answers: string[] = [];
      for (const setting of ["off", "on"]) {
        reset(); process.env.ASSISTANT_STREAM = setting;
        const response = await streamed(body);
        expect(response.headers.get("content-type")).toMatch(/^application\/json/);
        answers.push(`${response.status} ${await response.text()}`);
      }
      expect(answers[1], JSON.stringify(body)).toBe(answers[0]);
    }
    const form = new FormData();
    form.set("file", new Blob(["x"], { type: "audio/webm" }), "a.webm");
    const audio = await POST(new Request(URL_, { method: "POST", headers: { origin: "https://example.com", accept: STREAM }, body: form }));
    expect(audio.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await audio.json()).toEqual({ transcript: "teksti" });
  });

  it("T-JSON-3 a request without conversationId/requestId/revision never streams (planWithoutConversation keeps JSON)", async () => {
    for (const body of [{ mode: "plan", text: "Sa porosi kam?" }, plan({ conversationId: undefined }), plan({ requestId: undefined }), plan({ revision: undefined })]) {
      reset();
      const response = await streamed(body);
      expect(response.headers.get("content-type"), JSON.stringify(body)).toMatch(/^application\/json/);
      await response.text();
    }
  });

  it("T-JSON-4 ASSISTANT_STREAM=admins: an owner who is not a platform admin gets JSON; an admin gets the stream", async () => {
    process.env.ASSISTANT_STREAM = "admins";
    const owner = await streamed(plan());
    expect(owner.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await owner.json()).toMatchObject({ message: "Sot ke 3 porosi." });
    reset(); process.env.ASSISTANT_STREAM = "admins";
    m.membership.mockResolvedValue({ admin: true, business: { id: "business", catalog_source: "internal" } });
    const admin = await streamed(plan());
    expect(admin.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(terminalOf((await read(admin)).events)).toMatchObject({ type: "done" });
    // Unset or unknown values fail closed.
    for (const value of [undefined, "", "yes", "ON "]) {
      reset();
      if (value === undefined) delete process.env.ASSISTANT_STREAM; else process.env.ASSISTANT_STREAM = value;
      m.membership.mockResolvedValue({ admin: true, business: { id: "business", catalog_source: "internal" } });
      const response = await streamed(plan());
      expect(response.headers.get("content-type"), String(value)).toMatch(/^application\/json/);
      await response.text();
    }
  });

  it("T-JSON-5 errors raised before the turn begins (origin, session, membership, size, allowance) answer JSON with today's status, never a stream", async () => {
    const cases: [string, () => Promise<Response>, number][] = [
      ["origin", () => POST(new Request(URL_, { method: "POST", headers: { origin: "https://evil.example", accept: STREAM, "content-type": "application/json" }, body: JSON.stringify(plan()) })), 403],
      ["session", async () => { m.user.mockResolvedValue(null); return streamed(plan()); }, 401],
      ["membership", async () => { m.membership.mockResolvedValue(null); return streamed(plan()); }, 403],
      ["size", () => streamed(JSON.stringify({ ...plan(), text: "x".repeat(2_300_000) })), 400],
      ["allowance", async () => { m.available = 0; return streamed(plan()); }, 400],
      ["stale revision (begin refused)", () => streamed(plan({ revision: 7 })), 409],
    ];
    for (const [name, call, status] of cases) {
      reset(); process.env.ASSISTANT_STREAM = "on";
      const response = await call();
      expect(response.headers.get("content-type"), name).toMatch(/^application\/json/);
      const body = await response.json();
      expect({ name, status: response.status, error: typeof body.error }).toEqual({ name, status, error: "string" });
    }
    expect(m.plan).not.toHaveBeenCalled();
    expect(streamEvents()).toEqual([]);
  });
});

describe("M1 · stream", () => {
  it("T-SSE-1 a streamed turn writes ready, statuses, then done whose result deep-equals the JSON body of the same fixture", async () => {
    const fixtures: [string, () => void][] = [
      ["plain", () => undefined],
      ["clarify", () => { m.plan.mockImplementation(planner(["context", "planner_model"], { message: DONE_BODIES.clarify.message, clarifying: true, choices: [...DONE_BODIES.clarify.choices] })); }],
      ["search then answer", () => { m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model"])); }],
      ["configuration", () => { m.plan.mockImplementation(planner(["context", "planner_model", "configuration_review", "configuration_execute"])); }],
      ["chart question path", () => { m.composed.mockResolvedValue(false); }],
    ];
    for (const [name, setup] of fixtures) {
      const { json, stream } = await both(setup);
      expect(stream.response.status, name).toBe(200);
      expect(stream.response.headers.get("content-type"), name).toBe("text/event-stream; charset=utf-8");
      expect(stream.response.headers.get("cache-control"), name).toBe("no-cache, no-transform");
      expect(stream.events[0], name).toEqual({ type: "ready", protocol: 1 });
      expect(stream.stages[0], name).toBe("begun");
      expect(stream.end, name).toMatchObject({ kind: "complete" });
      const terminal = terminalOf(stream.events)!;
      expect(terminal.type, name).toBe("done");
      expect(json.status, name).toBe(200);
      expect((terminal as { result: unknown }).result, name).toEqual(json.body);
      // The same reply is stored either way.
      expect(stream.messages, name).toEqual(json.messages);
    }
    reset(); m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model", "configuration_review"]));
    expect((await read(await streamed(plan()))).stages).toEqual(["begun", "context", "model", "search", "model", "proposal"]);
    reset(); m.composed.mockResolvedValue(false);
    expect((await read(await streamed(plan()))).stages).toEqual(["begun", "chart", "context", "model"]);
  });

  it("T-SSE-2 an error at each stage (context, chart, relation, prior_plan, model, search, proposal, storage) ends with error carrying today's status and body", async () => {
    // chart and storage fail at their real sites (report-chart, finish); the others fail inside a phase the mocked
    // planner enters through the request's TurnTiming, as the real code does with timed().
    const stages: [string, TurnPhase | "storage", unknown][] = [
      ["context", "context", new AssistantError("Konteksti nuk u lexua.")],
      ["chart", "chart_intent", new Error("model down")],
      ["relation", "relation", new Error("model down")],
      ["prior_plan", "prior_plan", new AssistantError("Plani i mëparshëm ndryshoi.")],
      ["model", "planner_model", new AssistantError("Kërkesa nuk u analizua. Provo përsëri ose jep më shumë hollësi.")],
      ["search", "reader", new Error("db down")],
      ["proposal", "configuration_execute", new AssistantError("Ndryshimi nuk u zbatua: asgjë nuk ndryshoi.")],
      ["storage", "storage", null],
    ];
    for (const [name, phase, error] of stages) {
      const setup = () => {
        if (phase === "storage") { store.failFinish = true; return; }
        if (phase === "chart_intent") { m.composed.mockResolvedValue(false); m.chart.mockRejectedValue(error); return; }
        m.plan.mockImplementation(planner(["context", phase as TurnPhase, "planner_model"], { message: "x" }, phase as TurnPhase, error));
      };
      const { json, stream } = await both(setup);
      expect(json.status, name).toBeGreaterThanOrEqual(400);
      const terminal = terminalOf(stream.events)!;
      expect(terminal, name).toEqual({ type: "error", status: json.status, body: json.body });
      expect(stream.stages[0], name).toBe("begun");
      if (phase !== "storage") expect(stream.stages, name).toContain(name === "storage" ? "model" : name);
      expect(stream.messages, name).toEqual(json.messages);
    }
  });

  it("T-SSE-3 over every fixture turn, no event before the terminal one carries a TERMINAL_ONLY_KEYS key (tokens, forms, calculations, previews, choices, reader args, prompts)", async () => {
    const turns: (() => void)[] = [
      () => undefined,
      () => { m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model"], { ...DONE_BODIES.prepared, persistence: undefined })); },
      () => { m.plan.mockImplementation(planner(["context", "planner_model"], { message: "?", clarifying: true, choices: ["a", "b"] })); },
      // A refusal that names the contract issues it broke: the issues never leave the server, in any event.
      () => { m.plan.mockImplementation(planner(["context", "planner_model"], null, "planner_model",
        new AssistantError("Asistenti propozoi një fushë të pavlefshme.", undefined, [{ code: "too_many_changes", field: "changes", actual: 13, limit: 12 }] as never))); },
    ];
    for (const setup of turns) {
      reset(); setup();
      const { events, raw } = await read(await streamed(plan()));
      const index = events.findIndex(isTerminal);
      expect(index).toBe(events.length - 1);
      for (const event of events.slice(0, index)) {
        const keys = Object.keys(event).filter(key => key !== "type");
        expect(keys.filter(key => TERMINAL_ONLY_KEYS.includes(key)), JSON.stringify(event)).toEqual([]);
        expect(keys.every(key => ["protocol", "stage"].includes(key)), JSON.stringify(event)).toBe(true);
      }
      expect(raw).not.toContain("too_many_changes");
      expect(raw).not.toContain("\"contract\"");
    }
  });

  it("T-SSE-4 the client disconnects mid-turn: the turn finishes, finish is stored, nothing throws, the outcome is in the history (disconnect is never Stop)", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    m.plan.mockImplementation(async (access: Planned["access"]) => {
      await access.session.timing.measure("planner_model", async () => { await gate; });
      return { message: "Sot ke 3 porosi." };
    });
    const response = await streamed(plan());
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("event: ready");
    await reader.cancel();
    release();
    await vi.waitFor(() => expect(store.messages.at(-1)).toMatchObject({ role: "assistant", kind: "normal", content: "Sot ke 3 porosi." }));
    await vi.waitFor(() => expect(streamEvents()).toEqual([expect.objectContaining({ point: "disconnected" })]));
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);
    expect(timingLines).toHaveLength(1);
    expect(timingLine()).toMatchObject({ mode: "plan", status: 200, stream: "disconnected" });
  });

  it("T-SSE-5 a progress sink that throws on every call: the turn's result and stored reply equal those of a turn without a sink", async () => {
    const ask = (timing: TurnTiming) => answerAssistantRequest({ slug: "demo", request: new Request("https://example.com"),
      access: { userId: "user", businessId: "business", modules: ["products"], catalogSource: "internal", session: { slug: "demo", request: new Request("https://example.com"), timing } } },
      { mode: "plan", text: "Sa porosi kam sot?", conversationId, requestId, revision: 0 });
    const runs: unknown[] = [];
    for (const sink of [null, () => { throw new Error("sink down"); }]) {
      reset(); m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model"]));
      const base = (await import("@/lib/business-assistant/turn-timing")).turnTiming();
      const result = await ask(sink ? observedTiming(base, sink) : base);
      runs.push({ result, messages: store.messages.map(({ role, kind, content }) => ({ role, kind, content })), phases: Object.keys(base.summary({ mode: "plan", status: 200 }).phases as object) });
    }
    expect(runs[1]).toEqual(runs[0]);
  });

  it("T-SSE-6 `begun` is emitted only after the request has been durably recorded (measure(\"begin\") ended without throwing), at most once, never for a failed begin; a duplicate in progress then ends with today's 409 and a stored one with today's recovered body, with no second planner call and no second charge", async () => {
    // New request: begun once, and the request is stored before the first status after it.
    m.plan.mockImplementation(async (access: Planned["access"]) => {
      expect(store.messages.some(x => x.request_id === requestId && x.role === "user")).toBe(true);
      await access.session.timing.measure("planner_model", async () => undefined);
      return { message: "Sot ke 3 porosi." };
    });
    const fresh = await read(await streamed(plan()));
    expect(fresh.stages.filter(stage => stage === "begun")).toHaveLength(1);
    expect(fresh.stages).toEqual(["begun", "model"]);

    // Duplicate while the first attempt is still running: begun (stored by the first), then today's 409.
    reset();
    let release!: (value: unknown) => void;
    m.plan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = await streamed(plan());
    await vi.waitFor(() => expect(m.plan).toHaveBeenCalled());
    const duplicate = await read(await streamed(plan({ revision: 0 })));
    expect(duplicate.stages).toEqual(["begun"]);
    expect(terminalOf(duplicate.events)).toMatchObject({ type: "error", status: 409 });
    release({ message: "Sot ke 3 porosi." });
    expect(terminalOf((await read(first)).events)).toMatchObject({ type: "done" });
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);

    // Stored: begun, then today's recovered body; no second planning or charge.
    const recovered = await read(await streamed(plan({ revision: 0 })));
    expect(recovered.stages).toEqual(["begun"]);
    const done = terminalOf(recovered.events) as { type: "done"; result: Record<string, unknown> };
    expect(done.type).toBe("done");
    expect(Object.keys(done.result).sort()).toEqual(["message", "persistence", "recovered", "saved"]);
    expect(m.plan).toHaveBeenCalledTimes(1);
    expect(m.counted.size).toBe(1);

    // A failed begin is never begun: today's JSON error, no stream at all.
    const stale = await streamed(plan({ revision: 9, requestId: "33333333-3333-4333-8333-333333333333" }));
    expect(stale.headers.get("content-type")).toMatch(/^application\/json/);
    expect(stale.status).toBe(409);
  });

  it("T-SSE-7 a duplicate request id on the stream ends with today's 409/recovered answer as its terminal event, without running the planner", async () => {
    // Pending (interrupted first attempt still marked pending): 409, as JSON gives.
    const pending = await both(() => undefined, () => plan({ revision: 0 }), async () => {
      store.messages.push({ seq: 1, request_id: requestId, role: "user", kind: "user", content: "Sa porosi kam sot?" });
      store.conversation.pending_request = requestId;
    });
    expect(pending.json.status).toBe(409);
    expect(terminalOf(pending.stream.events)).toEqual({ type: "error", status: 409, body: pending.json.body });
    // Stored reply: recovered, as JSON gives.
    const stored = await both(() => undefined, () => plan({ revision: 0 }), async () => {
      process.env.ASSISTANT_STREAM = "off"; await (await post(plan())).text(); m.plan.mockClear();
    });
    expect(terminalOf(stored.stream.events)).toEqual({ type: "done", result: stored.json.body });
    expect(m.plan).not.toHaveBeenCalled();
  });

  it("T-SSE-8 heartbeats are written every HEARTBEAT_MS while the turn runs and stop after the terminal event", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let release!: () => void;
      m.plan.mockImplementation(async () => { await new Promise<void>(resolve => { release = resolve; }); return { message: "ok" }; });
      const response = await streamed(plan());
      const reader = response.body!.getReader();
      const chunks: string[] = [];
      const decoder = new TextDecoder();
      await vi.waitFor(() => expect(m.plan).toHaveBeenCalled());
      vi.advanceTimersByTime(HEARTBEAT_MS * 3);
      release();
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(decoder.decode(value)); }
      const raw = chunks.join("");
      expect(raw.match(/: hb\n\n/g)).toHaveLength(3);
      expect(raw.lastIndexOf(": hb")).toBeLessThan(raw.indexOf("event: done"));
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(HEARTBEAT_MS * 3);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("T-ALS-1 a streamed turn records record_ai_usage for its business: the work starts inside meteredRoute, not in the stream's pull()", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    m.plan.mockImplementation(async (access: Planned["access"]) => {
      await access.session.timing.measure("planner_model", async () => { await gate; m.usageBusiness.push(aiUsageBusiness()); });
      return { message: "ok" };
    });
    const response = await streamed(plan());
    // The Response is already returned and nobody reads it yet: the turn keeps the request's metering scope.
    release();
    await vi.waitFor(() => expect(m.usageBusiness).toEqual(["business"]));
    expect(terminalOf((await read(response)).events)).toMatchObject({ type: "done" });
    expect(aiUsageBusiness()).toBeUndefined();
  });

  it("T-ALS-2 after() callbacks scheduled during a streamed turn (usage recording, mobile notifications, knowledge.answer_request transport) run as in the JSON path", async () => {
    const calls: number[] = [];
    for (const setting of ["off", "on"]) {
      reset(); process.env.ASSISTANT_STREAM = setting;
      const response = await streamed(plan(), { authorization: "Bearer native.jwt" });
      if (setting === "on") expect(terminalOf((await read(response)).events)).toMatchObject({ type: "done" });
      else expect(response.status).toBe(200);
      await response.text().catch(() => undefined);
      calls.push(m.after.mock.calls.length);
    }
    // Same callbacks, registered while the request is still open (the stream ends only at its terminal event).
    expect(calls[1]).toBe(calls[0]);
    expect(calls[0]).toBeGreaterThan(0);
  });

  it("T-ALS-3 no after(callback) is registered once the request is recorded (`begun`): Next never runs one first registered after the client left (e2e/streaming-runtime.mjs); after(promise) stays allowed", async () => {
    // Each after() call is marked by whether the request was already durably recorded, i.e. whether `begun` could have
    // opened the stream. Covers the route, request.ts and persistence.ts; the planner path (service.ts, operations) is
    // mocked here and is guarded statically by src/lib/business-assistant/stream-lifecycle.test.ts.
    const kinds: [string, () => void][] = [
      ["plain", () => undefined],
      ["clarify", () => { m.plan.mockImplementation(planner(["context", "planner_model"], { message: "Cilën?", clarifying: true, choices: ["A", "B"] })); }],
      ["search then answer", () => { m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model"])); }],
      ["configuration", () => { m.plan.mockImplementation(planner(["context", "planner_model", "configuration_review", "configuration_execute"])); }],
      ["chart question path", () => { m.composed.mockResolvedValue(false); }],
      ["error", () => { m.plan.mockImplementation(planner(["context", "planner_model"], undefined, "planner_model")); }],
    ];
    for (const [name, setup] of kinds) {
      reset(); process.env.ASSISTANT_STREAM = "on"; setup();
      const registered: boolean[] = [];
      m.after.mockImplementation((task: unknown) => {
        if (typeof task === "function") registered.push(store.messages.some(x => x.request_id === requestId && x.role === "user"));
      });
      const { events } = await read(await streamed(plan(), { authorization: "Bearer native.jwt" }));
      expect(terminalOf(events), name).toBeDefined();
      expect(registered.length, name).toBeGreaterThan(0); // the mobile notification callback, before the turn began
      expect(registered.filter(Boolean), name).toEqual([]);
    }
    // Control: the check sees a callback registered inside the turn.
    reset(); process.env.ASSISTANT_STREAM = "on";
    const inner = planner(["context", "planner_model"]);
    m.plan.mockImplementation(async (access: Planned["access"]) => { m.after(() => undefined); return inner(access); });
    const marks: boolean[] = [];
    m.after.mockImplementation((task: unknown) => {
      if (typeof task === "function") marks.push(store.messages.some(x => x.request_id === requestId && x.role === "user"));
    });
    await read(await streamed(plan(), { authorization: "Bearer native.jwt" }));
    expect(marks).toEqual([false, true]);
  });

  it("T-CHAR-1 plan-request.characterization snapshot unchanged with a sink and no signal", async () => {
    // service.ts is not changed by M1 and plan-request.characterization.test.ts runs unchanged in the suite. Here: the
    // planner path sees the observed timing only as a TurnTiming: same phases, same order, same result as the plain one.
    const record = (base: TurnTiming) => {
      const seen: string[] = [];
      return { seen, timing: { ...base, measure: <T,>(phase: TurnPhase, work: () => Promise<T>) => { seen.push(phase); return base.measure(phase, work); } } as TurnTiming };
    };
    const { turnTiming } = await import("@/lib/business-assistant/turn-timing");
    const runs: unknown[] = [];
    for (const observed of [false, true]) {
      reset(); m.plan.mockImplementation(planner(["context", "planner_model", "reader", "planner_model"]));
      const recorded = record(turnTiming());
      const timing = observed ? observedTiming(recorded.timing, () => undefined) : recorded.timing;
      const result = await answerAssistantRequest({ slug: "demo", request: new Request("https://example.com"),
        access: { userId: "user", businessId: "business", modules: ["products"], catalogSource: "internal", session: { slug: "demo", request: new Request("https://example.com"), timing } } },
        { mode: "plan", text: "Sa porosi kam sot?", conversationId, requestId, revision: 0 });
      runs.push({ result, phases: recorded.seen });
    }
    expect(runs[1]).toEqual(runs[0]);
  });
});

describe("M1 · terminal bookkeeping", () => {
  it("writes one timing line at the terminal event, covering the whole turn, and records assistant.stream once", async () => {
    m.plan.mockImplementation(planner(["context", "planner_model"]));
    const { events } = await read(await streamed(plan()));
    expect(terminalOf(events)).toMatchObject({ type: "done" });
    expect(timingLines).toHaveLength(1);
    const line = timingLine();
    expect(line).toMatchObject({ business: "business", request: requestId, mode: "plan", status: 200, stream: "completed" });
    expect(Object.keys(line.phases)).toEqual(expect.arrayContaining(["begin", "context", "planner_model", "persist", "billing"]));
    expect(streamEvents()).toEqual([{ businessId: "business", capability: "assistant.stream", point: "completed", mode: "live", ref: requestId }]);
  });

  it("a streamed error keeps today's status in its timing line and is recorded as failed with that status", async () => {
    m.plan.mockImplementation(planner(["planner_model"], null, "planner_model"));
    await read(await streamed(plan()));
    expect(timingLines).toHaveLength(1);
    expect(timingLine()).toMatchObject({ status: 400, stream: "failed" });
    expect(streamEvents()).toEqual([expect.objectContaining({ point: "failed", reason: "status_400" })]);
  });

  it("the JSON path's timing line is unchanged: no stream field, written once", async () => {
    process.env.ASSISTANT_STREAM = "off";
    await (await streamed(plan())).json();
    expect(timingLines).toHaveLength(1);
    expect(timingLine()).not.toHaveProperty("stream");
    expect(streamEvents()).toEqual([]);
  });
});

describe("M2 · Stop", () => {
  it.todo("T-STOP-1 Stop before markPossibleEffect: answer `stopping`; the planner request received an aborted signal; turn stored read_failed with reason `stopped`; no message charged");
  it.todo("T-STOP-2 Stop after markPossibleEffect: answer `detached`; the signal is never aborted; the turn completes and is stored");
  it.todo("T-STOP-3 the race: Stop between askModel resolving and handleProposal: either the checkpoint throws before markPossibleEffect, or Stop sees effect=true; never both, never neither");
  it.todo("T-STOP-4 Stop for a confirm, onboarding answer or booking selection: `detached` (their turns are not bound to a stop gate)");
  it.todo("T-STOP-5 Stop with another user's or another business's request id: `unknown`, the same answer as for an id never seen");
  it.todo("T-STOP-6 Stop after the turn finished, before it registered, or on another instance: `unknown`; the registry is empty after every turn (finally)");
  it.todo("T-STOP-7 `stopping` followed by a turn that was past its last checkpoint ends with done: the client shows the answer, never 'stopped'");
  it.todo("T-ISO-1 two concurrent turns of two businesses: stopping one never aborts the other's signal; each records its own usage");
  it.todo("T-ISO-2 a concurrent customer turn (processConversationMessage, mocked model) during an Assistant Stop receives no signal and its result is unchanged");
  it.todo("T-ISO-3 confirming knowledge.answer_request then running the after() callbacks: continueTransport sees no Assistant signal or sink");
  it.todo("T-METER-1 the aborted planner request takes the no_response path: no record, no throw from metering; planning.usage counts only completed calls");
});

describe("Stage 1 · Progressive Verified Data through the route (ASSISTANT_STREAM_DATA)", () => {
  type DataAccess = { session: { timing: TurnTiming; data?: import("@/lib/business-assistant/read-data").ReadDataSession } };
  const SURFACE = { type: "surface", version: 2, root: "read_unit", components: [], data: {} } as unknown as import("@/lib/presentation/protocol").Surface;
  const previousData = process.env.ASSISTANT_STREAM_DATA;
  afterEach(() => { if (previousData === undefined) delete process.env.ASSISTANT_STREAM_DATA; else process.env.ASSISTANT_STREAM_DATA = previousData; });
  const seen: (DataAccess["session"]["data"] | "absent")[] = [];
  /** A planner that does what service.ts does: emits one unit per read through the request's own carrier, then (for an
   * answer) records each unit's disposition. */
  const reading = (dispositions: Record<string, "bound" | "sectioned"> | null, units = ["an_a", "an_b"], fail = false) =>
    async (access: DataAccess) => {
      seen.push(access.session.data ?? "absent");
      await access.session.timing.measure("planner_model", async () => undefined);
      const data = access.session.data;
      for (const unit of units) await access.session.timing.measure("reader", async () => {
        if (data?.on) { data.collected++; data.transport.attempted++; if (data.emit?.(unit, SURFACE)) data.transport.enqueued++; else if (data.emit) data.transport.dropped++; }
      });
      if (fail) throw new AssistantError("Kërkesa nuk u analizua. Provo përsëri ose jep më shumë hollësi.");
      if (data?.on && dispositions) data.dispositions = dispositions;
      return { message: "Sot ke 3 porosi." };
    };
  const readDataEvents = () => m.events.mock.calls.flatMap(call => call[0] as { capability: string; point: string; reason?: string; durationMs?: number }[])
    .filter(e => e.capability === "assistant.read_data");
  beforeEach(() => { seen.length = 0; });

  it("off (unset, off, or any other value): the planner's access is today's, with no data carrier, on JSON and stream", async () => {
    for (const value of [undefined, "off", "yes"]) {
      if (value === undefined) delete process.env.ASSISTANT_STREAM_DATA; else process.env.ASSISTANT_STREAM_DATA = value;
      reset(); m.plan.mockImplementation(reading(null));
      await (await post(plan())).text();
      reset(); m.plan.mockImplementation(reading(null));
      await (await streamed(plan())).text();
    }
    expect(seen).toEqual(Array(6).fill("absent"));
    expect(readDataEvents()).toEqual([]);
  });

  it("admins: only a platform admin is admitted; on: everyone. JSON gets the switch without a writer", async () => {
    process.env.ASSISTANT_STREAM_DATA = "admins";
    m.plan.mockImplementation(reading(null));
    await (await streamed(plan())).text();
    reset(); m.membership.mockResolvedValue({ admin: true, business: { id: "business", catalog_source: "internal" } }); m.plan.mockImplementation(reading(null));
    await (await streamed(plan())).text();
    process.env.ASSISTANT_STREAM_DATA = "on";
    reset(); m.plan.mockImplementation(reading(null));
    await (await post(plan())).text();
    expect(seen[0]).toBe("absent");
    expect(seen[1]).toMatchObject({ on: true, language: "sq" });
    expect(typeof (seen[1] as { emit?: unknown }).emit).toBe("function");
    expect(seen[2]).toMatchObject({ on: true });
    expect((seen[2] as { emit?: unknown }).emit).toBeUndefined();
  });

  it("stream: data events after begun and before the one done; transport counts apart from dispositions; one charge", async () => {
    process.env.ASSISTANT_STREAM_DATA = "on";
    m.plan.mockImplementation(reading({ an_a: "bound", an_b: "sectioned" }));
    const { events } = await read(await streamed(plan({ language: "en" })));
    const types = events.map(e => e.type);
    expect(types.indexOf("data")).toBeGreaterThan(types.indexOf("status"));
    expect(types.filter(t => t === "data")).toHaveLength(2);
    expect(types.at(-1)).toBe("done");
    expect(events.filter(isTerminal)).toHaveLength(1);
    expect((seen[0] as { language: string }).language).toBe("en");
    expect(m.counted.size).toBe(1);
    expect(m.charge).toHaveBeenCalledTimes(1);
    const line = timingLine();
    expect(line).toMatchObject({ stream: "completed", data: { attempted: 2, invalid: 0, enqueued: 2, dropped: 0, collected: 2 } });
    expect(line.firstStatusMs).toBeGreaterThanOrEqual(0);
    await vi.waitFor(() => expect(readDataEvents()).toEqual([expect.objectContaining({ point: "streamed",
      reason: "att:2:inv:0:enq:2:drop:0:b:1:s:1:nr:0:completed" })]));
  });

  it("the client disconnects after data and the reply is still stored: its dispositions stand; only the transport says disconnected", async () => {
    process.env.ASSISTANT_STREAM_DATA = "on";
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    m.plan.mockImplementation(async (access: DataAccess) => {
      const data = access.session.data!;
      await access.session.timing.measure("planner_model", async () => undefined);
      await access.session.timing.measure("reader", async () => { data.collected++; data.transport.attempted++; if (data.emit!("an_a", SURFACE)) data.transport.enqueued++; });
      await gate;
      // After the client left: the writer refuses (never a claim of delivery); the turn and its reply go on.
      await access.session.timing.measure("reader", async () => { data.collected++; data.transport.attempted++; if (data.emit!("an_b", SURFACE)) data.transport.enqueued++; else data.transport.dropped++; });
      data.dispositions = { an_a: "bound", an_b: "sectioned" };
      return { message: "Sot ke 3 porosi." };
    });
    const response = await streamed(plan());
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    release();
    await vi.waitFor(() => expect(store.messages.at(-1)).toMatchObject({ role: "assistant", kind: "normal", content: "Sot ke 3 porosi." }));
    await vi.waitFor(() => expect(readDataEvents()).toHaveLength(1));
    expect(readDataEvents()[0].reason).toBe("att:2:inv:0:enq:1:drop:1:b:1:s:1:nr:0:disconnected");
    expect(m.counted.size).toBe(1);
  });

  it("a failed turn after data: today's error; every unit not retained; the transport counts are still its own", async () => {
    process.env.ASSISTANT_STREAM_DATA = "on";
    m.plan.mockImplementation(reading({ an_a: "bound", an_b: "sectioned" }, ["an_a", "an_b"], true));
    const { events } = await read(await streamed(plan()));
    expect(events.at(-1)?.type).toBe("error");
    await vi.waitFor(() => expect(readDataEvents()).toEqual([expect.objectContaining({ reason: "att:2:inv:0:enq:2:drop:0:b:0:s:0:nr:2:failed" })]));
    expect(m.counted.size).toBe(0);
  });

  it("a non-answer that read data (no dispositions): every unit not retained, the reply returned as usual", async () => {
    process.env.ASSISTANT_STREAM_DATA = "on";
    m.plan.mockImplementation(reading(null));
    await read(await streamed(plan()));
    await vi.waitFor(() => expect(readDataEvents()).toEqual([expect.objectContaining({ reason: "att:2:inv:0:enq:2:drop:0:b:0:s:0:nr:2:completed" })]));
  });

  it("no read: no read_data event at all", async () => {
    process.env.ASSISTANT_STREAM_DATA = "on";
    m.plan.mockImplementation(reading(null, []));
    await read(await streamed(plan()));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(readDataEvents()).toEqual([]);
  });

  describe("Stage 2a · ASSISTANT_STREAM_DATA_READERS", () => {
    const previousReaders = process.env.ASSISTANT_STREAM_DATA_READERS;
    afterEach(() => { if (previousReaders === undefined) delete process.env.ASSISTANT_STREAM_DATA_READERS; else process.env.ASSISTANT_STREAM_DATA_READERS = previousReaders; });

    it("reaches the request's session, read at each request; unset, unknown or discovery is Stage 1", async () => {
      process.env.ASSISTANT_STREAM_DATA = "on";
      for (const value of [undefined, "", "discovery,foo", "analytics,follow_up,order_detail", "follow_up"]) {
        if (value === undefined) delete process.env.ASSISTANT_STREAM_DATA_READERS; else process.env.ASSISTANT_STREAM_DATA_READERS = value;
        reset(); m.plan.mockImplementation(reading(null, []));
        await (await streamed(plan())).text();
      }
      expect(seen.map(s => (s as { readers: readonly string[] }).readers)).toEqual([["analytics"], ["analytics"], ["analytics"],
        ["analytics", "follow_up", "order_detail"], ["analytics", "follow_up"]]);
    });

    it("with the data switch off, the reader list admits nothing: no carrier at all", async () => {
      process.env.ASSISTANT_STREAM_DATA = "off";
      process.env.ASSISTANT_STREAM_DATA_READERS = "analytics,follow_up,order_detail";
      m.plan.mockImplementation(reading(null));
      await (await streamed(plan())).text();
      expect(seen).toEqual(["absent"]);
      expect(readDataEvents()).toEqual([]);
    });

    it("skipped reads: on the timing line and, only when there are any, in the streamed reason; one charge", async () => {
      process.env.ASSISTANT_STREAM_DATA = "on";
      process.env.ASSISTANT_STREAM_DATA_READERS = "analytics,follow_up,order_detail";
      m.plan.mockImplementation(async (access: DataAccess) => {
        const data = access.session.data!;
        await access.session.timing.measure("planner_model", async () => undefined);
        await access.session.timing.measure("reader", async () => { data.skipped.standing = 1; });
        await access.session.timing.measure("reader", async () => { data.collected++; data.transport.attempted++; if (data.emit!("follow_ups", SURFACE)) data.transport.enqueued++; });
        data.dispositions = { follow_ups: "sectioned" };
        return { message: "Sot ke 3 porosi." };
      });
      await read(await streamed(plan()));
      expect(timingLine()).toMatchObject({ data: { attempted: 1, enqueued: 1, collected: 1, skipped: { standing: 1 } } });
      await vi.waitFor(() => expect(readDataEvents()).toEqual([expect.objectContaining({ reason: "att:1:inv:0:enq:1:drop:0:b:0:s:1:nr:0:sk:1:completed" })]));
      expect(m.counted.size).toBe(1);
      expect(m.charge).toHaveBeenCalledTimes(1);
    });

    it("only skipped reads: the streamed event still says so", async () => {
      process.env.ASSISTANT_STREAM_DATA = "on";
      process.env.ASSISTANT_STREAM_DATA_READERS = "order_detail";
      m.plan.mockImplementation(async (access: DataAccess) => {
        access.session.data!.skipped.fit = 1;
        return { message: "Sot ke 3 porosi." };
      });
      await read(await streamed(plan()));
      await vi.waitFor(() => expect(readDataEvents()).toEqual([expect.objectContaining({ reason: "att:0:inv:0:enq:0:drop:0:b:0:s:0:nr:0:sk:1:completed" })]));
    });
  });
});
