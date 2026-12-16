/**
 * How a durable Assistant request is charged against the payer's message allowance (one reply = one message).
 *
 * The real request.ts and persistence.ts run against an in-memory copy of write_assistant_conversation (begin/finish/fail,
 * request-id idempotency, the pending lock). The planner, the billing RPC and the other services are mocked.
 *
 * Contract: a request whose reply is stored is charged exactly once, however often it is resent; a request that stored no
 * reply is not charged.
 */
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  plan: vi.fn(),
  charge: vi.fn<(business: string) => Promise<boolean>>(async () => true),
}));
vi.mock("@/lib/business-assistant/service", () => ({
  planRequest: m.plan, executeTicket: vi.fn(), openTicket: vi.fn(), prepareBookingSelection: vi.fn(), loadSelectedContext: vi.fn(),
}));
vi.mock("@/lib/billing/service", () => ({ loadBillingUsage: async () => ({ available: 100 }), consumeAssistantMessage: m.charge }));
vi.mock("@/lib/onboarding/assistant-chat", () => ({ onboardingTurn: async () => null, remindOnboarding: async (_a: unknown, _c: unknown, result: unknown) => result }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ composedAnswersOn: async () => true }));
vi.mock("@/lib/business-assistant/materials", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/business-assistant/materials")>(), resolveMaterials: async () => [],
}));
vi.mock("@/lib/business-assistant/request-relation", () => ({ isIndependentRequest: async () => false }));
vi.mock("@/lib/business-assistant/report-chart", () => ({ reportChartQuestion: async () => null, orderChartReply: vi.fn() }));
vi.mock("@/lib/business-assistant/briefing-intent", () => ({ briefingQuestion: async () => null }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: vi.fn(async () => null) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));

/** In-memory write_assistant_conversation, following supabase/migrations/20261125160000_context_conversation_titles.sql. */
type Message = { seq: number; request_id: string; role: "user" | "assistant"; kind: string; content: string };
const store = vi.hoisted(() => ({
  conversation: { id: "", revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null as string | null, message_seq: 0 },
  messages: [] as Message[],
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
  store.messages.push({ seq: ++c.message_seq, request_id: args.p_request, role: "assistant",
    kind: args.p_operation === "fail" ? "interrupted" : args.p_payload.outcome ? "backend_outcome" : "normal", content: args.p_payload.content ?? "" });
  c.pending_request = null;
  c.revision++;
  return { data: { ...c }, error: null };
});
/** The chained selects persistence.ts makes; filters by equality only. */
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
    eq: (key: string, value: unknown) => { if (key !== "conversation_id" && key !== "id" && key !== "business_id" && key !== "owner_user_id" && key !== "revision") filters[key] = value; return query; },
    maybeSingle: async () => { const { data } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error: null }; },
    then: (ok: (value: unknown) => unknown, fail?: (error: unknown) => unknown) => Promise.resolve(result()).then(value => ({ ...value, data: Array.isArray(value.data) ? [...value.data].reverse() : value.data })).then(ok, fail),
  };
  return query;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc, from }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ from }) }));

import { answerAssistantRequest } from "./request";

const conversationId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const access = { userId: "user", businessId: "business", modules: ["products"], catalogSource: "internal" };
const ask = (revision = 0, id = requestId) => answerAssistantRequest(
  { slug: "demo", request: new Request("https://example.com"), access },
  { mode: "plan", text: "Sa porosi kam sot?", conversationId, requestId: id, revision },
);

beforeEach(() => {
  vi.clearAllMocks();
  store.conversation = { id: conversationId, revision: 0, plan_revision: 0, title: "Bisedë", title_generated: true, pending_request: null, message_seq: 0 };
  store.messages = [];
  m.plan.mockResolvedValue({ message: "Sot ke 3 porosi." });
  m.charge.mockResolvedValue(true);
});

it("charges one message for a request whose reply is stored", async () => {
  const result = await ask();
  expect(result).toMatchObject({ message: "Sot ke 3 porosi." });
  expect(m.charge).toHaveBeenCalledTimes(1);
  expect(m.charge).toHaveBeenCalledWith("business");
});

it("does not charge a request that stored no reply", async () => {
  m.plan.mockRejectedValueOnce(new Error("model down"));
  await expect(ask()).rejects.toThrow();
  expect(store.messages.at(-1)).toMatchObject({ role: "assistant", kind: "interrupted" });
  expect(m.charge).not.toHaveBeenCalled();
});

it("does not charge a resend while the first send is still running (409)", async () => {
  let release!: (value: unknown) => void;
  m.plan.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const first = ask();
  await vi.waitFor(() => expect(m.plan).toHaveBeenCalled());
  await expect(ask()).rejects.toMatchObject({ status: 409 });
  release({ message: "Sot ke 3 porosi." });
  await first;
  expect(m.plan).toHaveBeenCalledTimes(1);
  expect(m.charge).toHaveBeenCalledTimes(1);
});

// A reply stored before billing ran (crash, lost connection to the database between finish and the charge) was never
// charged. Its resend is recovered without planning again; today it is charged then, which keeps the total at one.
// A fix that simply skips the charge on recovered requests breaks this case: the reply would never be charged.
it("charges once in total when the reply was stored but billing never ran, and the request is resent", async () => {
  m.charge.mockRejectedValueOnce(new Error("process stopped before billing"));
  await expect(ask()).rejects.toThrow("process stopped before billing");
  expect(store.messages.at(-1)).toMatchObject({ role: "assistant", kind: "normal" });
  const recovered = await ask();
  expect(recovered).toMatchObject({ recovered: true });
  expect(m.plan).toHaveBeenCalledTimes(1);
  expect(m.charge).toHaveBeenCalledTimes(2); // one failed attempt + one success
});

// KNOWN DEFECT (Phase 0, docs/research/progressive-streaming-phase0.md): a resent request whose reply and charge were
// both stored is recovered without planning again, but is charged again each time. Fixing it needs a per-request charge
// record (a migration), which awaits approval. `it.fails` keeps the suite green while the defect stands; when the fix
// lands this test starts failing and must become a plain `it`.
it.fails("charges a request once even when its stored reply is recovered by resends", async () => {
  await ask();
  for (let resend = 0; resend < 3; resend++) expect(await ask()).toMatchObject({ recovered: true });
  expect(m.plan).toHaveBeenCalledTimes(1);
  expect(m.charge).toHaveBeenCalledTimes(1);
});
