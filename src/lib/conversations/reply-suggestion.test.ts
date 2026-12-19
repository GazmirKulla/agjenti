import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReplyUnavailable } from "@/lib/orchestration/reading-failure";

const create = vi.fn();
const turn = vi.fn();
const recorded: { point: string; reason?: string }[] = [];
let context: unknown = null;
type Row = { id: string; source: string; body: string | null; direction: string; delivery_status: string | null; sent_via: string | null;
  external_message_id: string | null; created_at: string; customer_deleted_at: string | null };
let rows: Row[] = [];
let stored: unknown = null;
const kept: unknown[] = [];
let keepError: unknown = null;

const clients: Record<string, unknown>[] = [];
vi.mock("@/lib/ai/openai", () => ({ default: class { constructor(options: Record<string, unknown>) { clients.push(options); } responses = { create }; } }));
vi.mock("@/lib/ai/prompts/files", () => ({ prompt: () => "action prompt" }));
vi.mock("./context", () => ({ loadConversationContext: async () => context }));
vi.mock("./process-conversation-message", () => ({ processConversationMessage: turn }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: { point: string; reason?: string }[]) => { recorded.push(...events); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => ({
  insert: (row: unknown) => { if (table === "reply_suggestions") kept.push(row);
    return { select: () => ({ single: async () => keepError ? { data: null, error: keepError } : { data: { id: "s1" }, error: null } }) }; } }) }) }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/agents/business-grounding", () => ({ readBusinessGrounding: async () => ({}) }));
vi.mock("@/lib/discovery/load-process", () => ({ loadBusinessProcess: async () => ({ process: null }) }));
vi.mock("@/lib/orchestration/grounding-context", () => ({ processGroundingContext: async () => ({
  products: { records: [] }, services: { records: [] }, knowledge: { records: [] } }) }));

const { availableActions, checkAction, quotedByCustomer, suggestReply } = await import("./reply-suggestion");

const chain = (result: unknown) => {
  const query: Record<string, unknown> = {};
  for (const name of ["select", "eq", "order", "limit", "not", "in", "is"]) query[name] = () => query;
  query.maybeSingle = async () => result;
  query.then = (resolve: (value: unknown) => void) => resolve(result);
  return query;
};
const db = { from: (table: string) => table === "messages" ? chain({ data: [...rows].reverse(), error: null })
  : table === "conversation_states" ? chain({ data: stored, error: null })
  : chain({ data: null, error: null }) } as never;

const forms = (order: boolean, services: number) => ({
  order: { enabled: order }, booking: { enabled: true, services: Array.from({ length: services }, (_, i) => ({ id: String(i), name: "Prerje" })) },
});
const conversationContext = (status: string, order = true) => ({
  conversation: { id: "c", status, channel: "instagram" }, customer: { linked: true }, forms: forms(order, 0),
  processes: [], orders: [], bookings: [], pendingOrder: null,
});
const message = (id: string, source: string, body: string | null, deleted = false): Row => ({
  id, source, body, direction: source === "customer" ? "inbound" : "outbound", delivery_status: source === "customer" ? null : "sent",
  sent_via: null, external_message_id: `m${id}`, created_at: `2026-12-01T10:0${id}:00Z`, customer_deleted_at: deleted ? "2026-12-01T11:00:00Z" : null });
const agentTurn = (reply: string, extra: Record<string, unknown> = {}) => ({ reply, debug: { source: "ai" }, ...extra });
const live = { schemaVersion: 4, mode: "live", businessId: "b", conversationId: "c", revision: 3, instances: {}, offers: {}, focusId: null, history: [] };

beforeEach(() => {
  create.mockReset(); turn.mockReset(); clients.length = 0;
  recorded.length = 0; stored = null; kept.length = 0; keepError = null;
  process.env.OPENAI_API_KEY = "test";
});

describe("availableActions", () => {
  it("offers only the forms this conversation has", () => {
    expect(availableActions({ forms: forms(true, 1), customer: { linked: false } } as never)).toEqual(["order", "booking", "customer"]);
    expect(availableActions({ forms: forms(false, 0), customer: { linked: true } } as never)).toEqual([]);
  });
});

describe("checkAction", () => {
  const customerMessages = ["Përshëndetje, a e keni puzzle-in me foto familjare?", "Ok, dua 2 copë. Sa ditë merr?"];
  const input = { allowed: ["order", "customer"] as ("order" | "booking" | "customer")[], customerMessages };
  it("keeps an allowed action quoted from the customer, whatever the spacing or case", () => {
    expect(checkAction({ action: { kind: "order", reason: "Klienti do 2 puzzle me foto.", evidence: "ok,  DUA 2 copë" } }, input))
      .toEqual({ kind: "order", reason: "Klienti do 2 puzzle me foto.", evidence: "ok,  DUA 2 copë" });
  });
  it("drops an action not offered, not quoted, or malformed", () => {
    expect(checkAction({ action: { kind: "booking", reason: "Takim", evidence: "dua 2 copë" } }, input)).toBeNull();
    expect(checkAction({ action: { kind: "order", reason: "Porosi", evidence: "dua 3 copë" } }, input)).toBeNull();
    expect(checkAction("nope", input)).toBeNull();
    expect(quotedByCustomer("", customerMessages)).toBe(false);
  });
});

describe("suggestReply: the Agent's own turn, isolated", () => {
  it("runs the Agent's turn on a test copy of the conversation, for the messages not yet answered, written for its channel", async () => {
    context = conversationContext("paused", false);
    stored = { collected: live, revision: 3 };
    rows = [message("1", "customer", "Sa kushton barriera?"), message("2", "agent", "3500 lekë."), message("3", "customer", "ok"), message("4", "customer", "sa zgjat bateria")];
    turn.mockResolvedValue(agentTurn("Bateria zgjat **2–3 muaj**."));
    const result = await suggestReply(db, "b", "c");
    const params = turn.mock.calls[0][0];
    expect(params).toMatchObject({ mode: "test", businessId: "b", message: "ok\nsa zgjat bateria", channel: "instagram", previousResponseId: null });
    // The real state stays live; the turn gets a test copy with the earlier conversation as history.
    expect(params.state.runtime).toMatchObject({ mode: "test", conversationId: "c", revision: 3 });
    expect(live.mode).toBe("live");
    expect(params.state.recentMessages.map((m: { content: string }) => m.content)).toEqual(["Sa kushton barriera?", "3500 lekë."]);
    expect(result && "suggestion" in result && result.suggestion).toEqual({ reply: "Bateria zgjat *2–3 muaj*.", action: null, unanswered: null, basedOn: "4", id: "s1" });
    // No form to open: no reading for the action.
    expect(create).not.toHaveBeenCalled();
    expect(recorded).toMatchObject([{ point: "suggested" }]);
  });

  it("leaves the question the sources do not answer to the owner, from the same turn", async () => {
    context = conversationContext("paused", false);
    rows = [message("1", "customer", "A bëni dërgesa në Kosovë?")];
    turn.mockResolvedValue(agentTurn("", { suspended: true, knowledgeGap: { question: "Dërgesa në Kosovë?", evidence: "dërgesa në Kosovë", requestId: null, acknowledged: false, handoff: false } }));
    const result = await suggestReply(db, "b", "c");
    expect(result && "suggestion" in result && result.suggestion).toMatchObject({ reply: "", unanswered: { question: "Dërgesa në Kosovë?" } });
    expect(recorded).toMatchObject([{ point: "unanswered" }]);
  });

  it("suggests the action read from the whole conversation next to the draft", async () => {
    context = conversationContext("paused");
    rows = [message("1", "customer", "doja te blija dy barriera"), message("2", "staff", "Patjetër."), message("3", "customer", "sa zgjat bateria")];
    turn.mockResolvedValue(agentTurn("Rreth 2–3 muaj."));
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ request: "Klienti do barriera.", action: { kind: "order", reason: "Klienti do dy barriera.", evidence: "doja te blija dy barriera" } }) });
    const result = await suggestReply(db, "b", "c");
    expect(turn.mock.calls[0][0].message).toBe("sa zgjat bateria");
    expect(JSON.parse(create.mock.calls[0][0].input).conversation).toBe("klienti: doja te blija dy barriera\nbiznesi: Patjetër.\nklienti: sa zgjat bateria");
    expect(result && "suggestion" in result && result.suggestion).toMatchObject({ reply: "Rreth 2–3 muaj.", action: { kind: "order" } });
    expect(recorded).toMatchObject([{ point: "suggested", reason: "order" }]);
    // Kept as the owner saw it, to compare later with what the business sent.
    expect(kept).toEqual([{ business_id: "b", conversation_id: "c", based_on: "3", reply: "Rreth 2–3 muaj.", action: "order", unanswered: false }]);
  });

  it("asks the model exactly as before: model, prompt, contract, limits and client options (request snapshot)", async () => {
    context = conversationContext("paused");
    rows = [message("1", "customer", "doja te blija dy barriera"), message("2", "staff", "Patjetër.")];
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ request: "", action: null }) });
    await suggestReply(db, "b", "c");
    const client = clients.find(options => "maxRetries" in options)!;
    expect({ ...client, timeout: typeof client.timeout === "number" && client.timeout > 5_000 && client.timeout <= 50_000 }).toMatchSnapshot();
    expect(create.mock.calls[0][0]).toMatchSnapshot();
  });

  it("turns a failed or unusable reading into the same outcomes as before", async () => {
    context = conversationContext("paused");
    rows = [message("1", "customer", "doja te blija dy barriera"), message("2", "staff", "Patjetër.")];
    // A quote the customer never wrote, or a form this conversation does not offer: no action, still a suggestion.
    create.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify({ request: "Klienti do barriera.", action: { kind: "order", reason: "Do barriera.", evidence: "dua tre barriera" } }) });
    create.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify({ request: "Klienti do barriera.", action: { kind: "booking", reason: "Takim.", evidence: "doja te blija dy barriera" } }) });
    for (let i = 0; i < 2; i++) expect(await suggestReply(db, "b", "c")).toMatchObject({ suggestion: { action: null } });
    // The provider fails, the answer is incomplete or is not JSON: the suggestion fails and is recorded with its own code.
    create.mockRejectedValueOnce(new Error("socket hang up"));
    await expect(suggestReply(db, "b", "c")).rejects.toThrow();
    create.mockResolvedValueOnce({ status: "incomplete", output_text: "" });
    await expect(suggestReply(db, "b", "c")).rejects.toThrow("suggestion_incomplete");
    create.mockResolvedValueOnce({ status: "completed", output_text: "{not json" });
    await expect(suggestReply(db, "b", "c")).rejects.toThrow();
    // Without a key nothing is sent.
    process.env.OPENAI_API_KEY = "";
    await expect(suggestReply(db, "b", "c")).rejects.toThrow("suggestion_unavailable");
    expect(create).toHaveBeenCalledTimes(5);
    expect(recorded.map(r => [r.point, r.reason])).toEqual([["nothing_open", undefined], ["nothing_open", undefined],
      ["failed", "model_provider"], ["failed", "suggestion_incomplete"], ["failed", "model_invalid"], ["failed", "suggestion_unavailable"]]);
  });

  it("still gives the suggestion when it cannot be kept", async () => {
    context = conversationContext("paused", false);
    rows = [message("1", "customer", "sa zgjat bateria")];
    turn.mockResolvedValue(agentTurn("Rreth 2–3 muaj."));
    keepError = { code: "42P01" };
    const result = await suggestReply(db, "b", "c");
    expect(result && "suggestion" in result && result.suggestion).toMatchObject({ reply: "Rreth 2–3 muaj.", id: null });
    expect(recorded).toMatchObject([{ point: "suggested" }]);
  });

  it("writes no draft when the business already answered everything", async () => {
    context = conversationContext("paused", false);
    rows = [message("1", "customer", "Faleminderit"), message("2", "staff", "S'ka përse!")];
    const result = await suggestReply(db, "b", "c");
    expect(turn).not.toHaveBeenCalled();
    expect(result && "suggestion" in result && result.suggestion).toMatchObject({ reply: "", action: null, unanswered: null });
    expect(recorded).toMatchObject([{ point: "nothing_open" }]);
  });

  it("refuses when the customer has written nothing to answer", async () => {
    context = conversationContext("paused");
    rows = [message("1", "staff", "Mirëdita"), message("2", "customer", "Sekret", true)];
    expect(await suggestReply(db, "b", "c")).toEqual({ refused: "no_customer_message" });
  });

  it("offers no stock text: a turn without the model, or one that fails, suggests nothing and is recorded", async () => {
    context = conversationContext("paused", false);
    rows = [message("1", "customer", "A e keni në të zezë?")];
    turn.mockResolvedValue({ reply: "Na vjen keq…", debug: { source: "fallback" } });
    await expect(suggestReply(db, "b", "c")).rejects.toThrow("suggestion_reply_fallback");
    turn.mockRejectedValue(new Error("timeout"));
    await expect(suggestReply(db, "b", "c")).rejects.toThrow("timeout");
    // The engine's own failure keeps its code: once every failure was model_failed and its cause could not be found.
    turn.mockRejectedValue(new ReplyUnavailable("reply_provider"));
    await expect(suggestReply(db, "b", "c")).rejects.toThrow();
    expect(kept).toEqual([]);
    expect(recorded).toMatchObject([{ point: "failed", reason: "suggestion_reply_fallback" }, { point: "failed", reason: "unexpected" },
      { point: "failed", reason: "reply_provider" }]);
  });
});
