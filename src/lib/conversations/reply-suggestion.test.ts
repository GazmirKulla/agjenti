import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();
const recorded: { point: string; reason?: string }[] = [];
let context: unknown = null;
let rows: { id: string; source: string; body: string | null; created_at: string; customer_deleted_at: string | null }[] = [];

vi.mock("@/lib/ai/openai", () => ({ default: class { responses = { create }; } }));
vi.mock("@/lib/ai/prompts/files", () => ({ prompt: () => "suggestion prompt" }));
vi.mock("./context", () => ({ loadConversationContext: async () => context }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: { point: string; reason?: string }[]) => { recorded.push(...events); } }));
vi.mock("@/lib/capabilities/enforcement", () => ({ runtimeModules: async () => null }));
vi.mock("@/lib/agents/business-grounding", () => ({ readBusinessGrounding: async () => ({}) }));
vi.mock("@/lib/catalogs/retrieval", () => ({ retrieveBusinessSources: async () => null }));
vi.mock("@/lib/discovery/load-process", () => ({ loadBusinessProcess: async () => ({ process: null }) }));
const product = { id: "11111111-1111-4111-8111-111111111111", name: "Puzzle druri", price_amount: 2500, currency: "ALL" };
vi.mock("@/lib/orchestration/grounding-context", () => ({ processGroundingContext: async () => ({
  products: { records: [product] }, services: { records: [] }, knowledge: { records: [] } }) }));

const { availableActions, checkSuggestion, quotedByCustomer, suggestReply } = await import("./reply-suggestion");

const chain = (result: unknown) => {
  const query: Record<string, unknown> = {};
  for (const name of ["select", "eq", "order", "limit", "not", "in", "is"]) query[name] = () => query;
  query.maybeSingle = async () => result;
  query.then = (resolve: (value: unknown) => void) => resolve(result);
  return query;
};
const db = { from: (table: string) => table === "messages" ? chain({ data: [...rows].reverse(), error: null })
  : table === "ai_agents" ? chain({ data: { instructions: "", communication: null }, error: null })
  : chain({ data: null, error: null }) } as never;

const forms = (order: boolean, services: number) => ({
  order: { enabled: order }, booking: { enabled: true, services: Array.from({ length: services }, (_, i) => ({ id: String(i), name: "Prerje" })) },
});
const conversationContext = (status: string) => ({
  conversation: { id: "c", status, channel: "instagram" }, customer: { linked: false }, forms: forms(true, 0),
  processes: [], orders: [], bookings: [], pendingOrder: null,
});
const message = (id: string, source: string, body: string | null, deleted = false) =>
  ({ id, source, body, created_at: `2026-12-01T10:0${id}:00Z`, customer_deleted_at: deleted ? "2026-12-01T11:00:00Z" : null });

beforeEach(() => {
  create.mockReset();
  recorded.length = 0;
  process.env.OPENAI_API_KEY = "test";
});

describe("availableActions", () => {
  it("offers only the forms this conversation has", () => {
    expect(availableActions({ forms: forms(true, 1), customer: { linked: false } } as never)).toEqual(["order", "booking", "customer"]);
    expect(availableActions({ forms: forms(false, 0), customer: { linked: true } } as never)).toEqual([]);
  });
});

describe("checkSuggestion", () => {
  const customerMessages = ["Përshëndetje, a e keni puzzle-in me foto familjare?", "Ok, dua 2 copë. Sa ditë merr?"];
  const input = { allowed: ["order", "customer"] as ("order" | "booking" | "customer")[], customerMessages };

  it("keeps an allowed action quoted from the customer, whatever the spacing or case", () => {
    const result = checkSuggestion({ reply: " Po, e kemi. ", unanswered: null,
      action: { kind: "order", reason: "Klienti do 2 puzzle me foto.", evidence: "ok,  DUA 2 copë" } }, input);
    expect(result.reply).toBe("Po, e kemi.");
    expect(result.action).toEqual({ kind: "order", reason: "Klienti do 2 puzzle me foto.", evidence: "ok,  DUA 2 copë" });
  });

  it("drops an action this conversation does not offer", () => {
    const result = checkSuggestion({ reply: "", unanswered: null, action: { kind: "booking", reason: "Takim", evidence: "dua 2 copë" } }, input);
    expect(result.action).toBeNull();
  });

  it("drops an action or question whose quote is not the customer's own words", () => {
    const result = checkSuggestion({ reply: "x", action: { kind: "order", reason: "Porosi", evidence: "dua 3 copë" },
      unanswered: { question: "Sa ditë merr?", evidence: "Sa ditë duhen për dërgesën?" } }, input);
    expect(result.action).toBeNull();
    expect(result.unanswered).toBeNull();
    expect(quotedByCustomer("", customerMessages)).toBe(false);
  });

  it("drops malformed output instead of repairing it", () => {
    expect(checkSuggestion("nope", input)).toEqual({ reply: "", action: null, unanswered: null });
    expect(checkSuggestion({ reply: 42, action: { kind: "order" }, unanswered: [] }, input)).toEqual({ reply: "", action: null, unanswered: null });
  });
});

describe("suggestReply", () => {
  it("suggests while the agent answers the conversation by itself too", async () => {
    context = conversationContext("active");
    rows = [message("1", "customer", "Hello")];
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ reply: "Përshëndetje!", unanswered: null, action: null }) });
    const result = await suggestReply(db, "b", "c");
    expect(result && "suggestion" in result && result.suggestion.reply).toBe("Përshëndetje!");
  });

  it("refuses when the customer has written nothing to answer", async () => {
    context = conversationContext("paused");
    rows = [message("1", "staff", "Mirëdita"), message("2", "customer", "Sekret", true)];
    expect(await suggestReply(db, "b", "c")).toEqual({ refused: "no_customer_message" });
  });

  it("returns the checked draft with catalog names rendered, based on the newest message", async () => {
    context = conversationContext("paused");
    rows = [message("1", "customer", "I want the wooden puzzle, 2 please"), message("2", "customer", null)];
    create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({
      reply: `Sure, [[product:${product.id}]] is available.`, unanswered: null,
      action: { kind: "order", reason: "Klienti do 2 puzzle druri.", evidence: "the wooden puzzle, 2 please" } }) });
    const result = await suggestReply(db, "b", "c");
    expect(result && "suggestion" in result && result.suggestion).toMatchObject({ action: { kind: "order" }, basedOn: "2" });
    const reply = result && "suggestion" in result ? result.suggestion.reply : "";
    expect(reply).toContain("Puzzle druri");
    expect(reply).not.toContain("[[product:");
    expect(JSON.parse(create.mock.calls[0][0].input).conversation).toBe("klienti: I want the wooden puzzle, 2 please");
    expect(recorded).toMatchObject([{ point: "suggested", reason: "order" }]);
  });

  it("records the failure and suggests nothing when the model fails", async () => {
    context = conversationContext("paused");
    rows = [message("1", "customer", "A e keni në të zezë?")];
    create.mockRejectedValue(new Error("timeout"));
    await expect(suggestReply(db, "b", "c")).rejects.toThrow("timeout");
    expect(recorded).toMatchObject([{ point: "failed", reason: "model_failed" }]);
  });
});
