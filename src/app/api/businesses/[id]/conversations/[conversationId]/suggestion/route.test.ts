import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ access: vi.fn(), suggest: vi.fn(), latest: vi.fn(), enabled: vi.fn(), state: vi.fn(), claim: vi.fn(), exit: vi.fn(),
  budget: vi.fn(), workloads: [] as string[] }));
vi.mock("@/lib/conversations/transport-access", async (original) => ({
  ...(await original<typeof import("@/lib/conversations/transport-access")>()), transportAccess: m.access,
}));
vi.mock("@/lib/conversations/reply-suggestion", () => ({ suggestReply: m.suggest, latestValidSuggestion: m.latest }));
vi.mock("@/lib/ai/usage", () => ({ attributeAiUsage: () => undefined, meteredRoute: <T,>(handler: T) => handler }));
vi.mock("@/lib/tracking/ai-workload", () => ({ withAiWorkload: (code: string, work: () => unknown) => { m.workloads.push(code); return work(); } }));
vi.mock("@/lib/conversations/auto-suggestion", () => ({ AUTO_SUGGESTION_BUDGET: { scope: "inbox.reply_suggestion_auto", defaultDailyMicroUsd: 100_000, ttlSeconds: 120 },
  autoSuggestionEnabled: m.enabled, autoSuggestionState: m.state, claimAutoSuggestion: m.claim, recordAutoExit: m.exit }));
vi.mock("@/lib/ai/budget", () => ({ withModelBudget: m.budget }));
import { GET, POST } from "./route";

const BIZ = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: BIZ, conversationId: CONV }) };
const req = (method: string) => new Request(`https://app.test/api/businesses/${BIZ}/conversations/${CONV}/suggestion`, { method });
// A new newest message for every test: the route remembers per process which message a generation answered.
let M = "";
beforeEach(() => {
  vi.clearAllMocks(); m.workloads = [];
  M = crypto.randomUUID();
  m.access.mockResolvedValue({ userId: "u", db: {} });
  m.enabled.mockReturnValue(false);
  m.state.mockResolvedValue({ refusal: null, newestId: M });
  m.claim.mockResolvedValue(true);
  m.budget.mockImplementation((_spec: unknown, call: () => unknown) => call());
});
const auto = (basedOn = M) => new Request(`https://app.test/api/businesses/${BIZ}/conversations/${CONV}/suggestion?auto=${basedOn}`, { method: "POST" });
const done = (id = "s1", basedOn = M) => ({ suggestion: { reply: "Po.", action: null, unanswered: null, basedOn, id } });

it("GET gives the stored valid suggestion with its business and conversation, and never generates", async () => {
  m.latest.mockResolvedValue({ id: "s1", reply: "Po.", basedOn: "m1", action: "order", unanswered: true });
  const res = await GET(req("GET"), ctx);
  expect(await res.json()).toEqual({ suggestion: { id: "s1", reply: "Po.", basedOn: "m1", action: "order", unanswered: true, businessId: BIZ, conversationId: CONV }, auto: false });
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(m.latest).toHaveBeenCalledWith(BIZ, CONV);
  expect(m.suggest).not.toHaveBeenCalled();
});

it("GET answers none when nothing valid is stored or the read fails, and refuses non-members before reading", async () => {
  m.latest.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down"));
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null, auto: false });
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null, auto: false });
  m.access.mockResolvedValue(null);
  expect((await GET(req("GET"), ctx)).status).toBe(403);
  expect(m.latest).toHaveBeenCalledTimes(2);
});

it("POST runs one generation for concurrent requests on the same conversation, then a new one when asked again", async () => {
  let finish!: (value: unknown) => void;
  m.suggest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = POST(req("POST"), ctx), second = POST(req("POST"), ctx);
  await vi.waitFor(() => expect(m.suggest).toHaveBeenCalledTimes(1));
  finish({ suggestion: { reply: "Po.", action: null, unanswered: null, basedOn: "m1", id: "s1" } });
  const bodies = await Promise.all([(await first).json(), (await second).json()]);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(m.suggest).toHaveBeenCalledTimes(1);
  m.suggest.mockResolvedValueOnce({ suggestion: { reply: "Po!", action: null, unanswered: null, basedOn: "m1", id: "s2" } });
  expect(await (await POST(req("POST"), ctx)).json()).toMatchObject({ id: "s2" });
  expect(m.suggest).toHaveBeenCalledTimes(2);
});

it("GET allows the automatic request only when enabled, nothing is stored and the state is eligible; it never generates", async () => {
  m.latest.mockResolvedValue(null);
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null, auto: false });
  expect(m.state).not.toHaveBeenCalled();
  m.enabled.mockReturnValue(true);
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null, auto: true });
  expect(m.state).toHaveBeenCalledWith(BIZ, CONV, null);
  m.state.mockResolvedValueOnce({ refusal: "already_attempted", newestId: M });
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null, auto: false });
  m.latest.mockResolvedValue({ id: "s1", reply: "Po.", basedOn: M, action: null, unanswered: false });
  expect((await (await GET(req("GET"), ctx)).json()).auto).toBe(false);
  expect(m.suggest).not.toHaveBeenCalled();
});

it("automatic POST: refused by the server's rules with zero model calls and no mark", async () => {
  for (const refusal of ["disabled", "not_paused", "not_awaiting", "window_closed", "stale", "already_attempted", "unavailable"]) {
    m.state.mockResolvedValueOnce({ refusal, newestId: M });
    const res = await POST(auto(), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe(refusal);
  }
  expect((await POST(auto("not-a-uuid"), ctx)).status).toBe(400);
  expect(m.suggest).not.toHaveBeenCalled();
  expect(m.claim).not.toHaveBeenCalled();
});

it("automatic POST: one generation, marked first, inside the automatic budget, labelled apart from the ✦", async () => {
  m.suggest.mockResolvedValueOnce(done());
  const res = await POST(auto(), ctx);
  expect(await res.json()).toMatchObject({ id: "s1", basedOn: M });
  expect(m.suggest).toHaveBeenCalledTimes(1);
  expect(m.claim.mock.invocationCallOrder[0]).toBeLessThan(m.suggest.mock.invocationCallOrder[0]);
  expect(m.budget.mock.calls[0][0]).toEqual({ businessId: BIZ, scope: "inbox.reply_suggestion_auto", defaultDailyMicroUsd: 100_000, ttlSeconds: 120 });
  expect(m.workloads).toEqual(["customer.reply_suggestion_auto", "customer.reply_suggestion_auto"]);
  expect(m.exit).toHaveBeenCalledWith(BIZ, CONV, M, "generated", expect.any(Number));
});

it("automatic POST: two tabs at once share one generation and one mark", async () => {
  let finish!: (value: unknown) => void;
  m.suggest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const a = POST(auto(), ctx), b = POST(auto(), ctx);
  await vi.waitFor(() => expect(m.suggest).toHaveBeenCalledTimes(1));
  finish(done());
  const bodies = await Promise.all([(await a).json(), (await b).json()]);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(m.suggest).toHaveBeenCalledTimes(1);
  expect(m.claim).toHaveBeenCalledTimes(1);
});

it("automatic and manual at once: one generation, whichever starts first", async () => {
  let finish!: (value: unknown) => void;
  m.suggest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  // The owner's ✦ first, then the automatic request joins it without a mark or a second reading.
  const manual = POST(req("POST"), ctx);
  await vi.waitFor(() => expect(m.suggest).toHaveBeenCalledTimes(1));
  const automatic = POST(auto(), ctx);
  await vi.waitFor(() => expect(m.state).toHaveBeenCalledTimes(1));
  finish(done());
  expect((await (await automatic).json()).id).toBe("s1");
  expect((await (await manual).json()).id).toBe("s1");
  expect(m.suggest).toHaveBeenCalledTimes(1);
  expect(m.claim).not.toHaveBeenCalled();
  // A new customer message; the automatic request first, then the ✦ joins it.
  M = crypto.randomUUID();
  m.state.mockResolvedValue({ refusal: null, newestId: M });
  m.suggest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = POST(auto(), ctx);
  await vi.waitFor(() => expect(m.suggest).toHaveBeenCalledTimes(2));
  const second = POST(req("POST"), ctx);
  finish(done("s2"));
  expect((await (await second).json()).id).toBe("s2");
  expect((await (await first).json()).id).toBe("s2");
  expect(m.suggest).toHaveBeenCalledTimes(2);
});

it("automatic POST: no model call when the mark cannot be written", async () => {
  m.claim.mockResolvedValueOnce(false);
  const res = await POST(auto(), ctx);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe("unavailable");
  expect(m.suggest).not.toHaveBeenCalled();
});

it("automatic POST: the budget's refusal, a changed conversation and a failure are recorded and shown as nothing", async () => {
  m.budget.mockResolvedValueOnce({ ok: false, reason: "budget_exhausted" });
  expect((await (await POST(auto(), ctx)).json()).code).toBe("budget");
  expect(m.exit).toHaveBeenLastCalledWith(BIZ, CONV, M, "budget_refused", expect.any(Number), "budget_exhausted");

  // A new customer message, or the owner answering from Instagram/WhatsApp, while it was prepared.
  m.suggest.mockResolvedValueOnce(done());
  m.state.mockResolvedValueOnce({ refusal: null, newestId: M }).mockResolvedValueOnce({ refusal: "not_awaiting", newestId: "44444444-4444-4444-8444-444444444444" });
  const stale = await POST(auto(), ctx);
  expect(stale.status).toBe(409);
  expect((await stale.json()).code).toBe("stale");
  expect(m.exit).toHaveBeenLastCalledWith(BIZ, CONV, M, "invalidated", expect.any(Number), "conversation_changed");

  // A newer message again (the previous one has been answered).
  M = crypto.randomUUID();
  m.state.mockResolvedValue({ refusal: null, newestId: M });
  m.suggest.mockRejectedValueOnce(new Error("suggestion_reply_fallback"));
  expect((await POST(auto(), ctx)).status).toBe(503);
  expect(m.exit).toHaveBeenLastCalledWith(BIZ, CONV, M, "failed", expect.any(Number), "suggestion_reply_fallback");
});

it("automatic POST after a ✦ generation finished for the same message (read just before it was stored): no second generation", async () => {
  m.suggest.mockResolvedValueOnce(done("s9"));
  await (await POST(req("POST"), ctx)).json();
  const res = await POST(auto(), ctx);
  expect((await res.json()).code).toBe("already_attempted");
  expect(m.suggest).toHaveBeenCalledTimes(1);
  expect(m.claim).not.toHaveBeenCalled();
});
