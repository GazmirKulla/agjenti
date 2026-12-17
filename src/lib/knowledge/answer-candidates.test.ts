import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
function from(table: string) {
  const filters: [string, string, unknown][] = [];
  const run = () => (tables[table] ?? []).filter(r => filters.every(([op, c, v]) =>
    op === "eq" ? r[c] === v : op === "in" ? (v as unknown[]).includes(r[c]) : String(r[c]) >= String(v)));
  const builder = {
    select: () => builder, order: () => builder, limit: () => builder,
    eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), builder),
    in: (c: string, v: unknown[]) => (filters.push(["in", c, v]), builder),
    gte: (c: string, v: unknown) => (filters.push(["gte", c, v]), builder),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: run(), error: null }),
  };
  return builder;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from }) }));
const { candidatesOf, ownerWroteAfter, verifiedCandidate } = await import("./answer-candidates");
const { answerRequestChanges } = await import("./requests");

const t = (minutes: number) => new Date(Date.UTC(2026, 11, 17, 10, minutes)).toISOString();
const message = (id: string, minutes: number, extra: Partial<Row> = {}): Row => ({ id, business_id: "b1", conversation_id: "c1", direction: "outbound", source: "staff",
  sent_via: null, delivery_status: "sent", body: "Dërgesa kushton 300 lekë.", created_at: t(minutes), ...extra });
const anchor = { conversationId: "c1", askedAt: t(10) };

beforeEach(() => { for (const k of Object.keys(tables)) delete tables[k]; });

describe("answer candidates (pure)", () => {
  it("the owner's delivered messages after the question, from Agjenti.app or the channel's app, newest first, at most two", () => {
    const rows = [message("m1", 5), message("m2", 12, { sent_via: "instagram_app" }), message("m3", 14), message("m4", 16, { sent_via: "whatsapp_app" })] as never[];
    expect(candidatesOf(anchor, rows).map(c => [c.messageId, c.channel])).toEqual([["m4", "whatsapp_app"], ["m3", "agjenti"]]);
  });

  it("never the Agent's, a campaign, an undelivered or an empty message, another chat's, or one before the question", () => {
    const rows = [message("a", 12, { source: "agent" }), message("b", 12, { sent_via: "campaign" }), message("c", 12, { delivery_status: "failed" }),
      message("d", 12, { body: "  " }), message("e", 12, { conversation_id: "c2" }), message("f", 9), message("g", 12, { direction: "inbound", source: "customer" })] as never[];
    expect(candidatesOf(anchor, rows)).toEqual([]);
    // An attachment-only owner message is no candidate, but the owner did write (the Agent then does not write again).
    expect(ownerWroteAfter(anchor, [message("h", 12, { body: null })] as never[])).toBe(true);
    expect(ownerWroteAfter(anchor, rows.filter(r => (r as Row).id !== "d"))).toBe(false);
  });
});

describe("verifiedCandidate (server check of the owner's choice)", () => {
  beforeEach(() => {
    tables.knowledge_request_conversations = [{ business_id: "b1", request_id: "r1", conversation_id: "c1", status: "waiting", created_at: t(10), message: { created_at: t(10) } },
      { business_id: "b1", request_id: "r2", conversation_id: "c1", status: "answered_by_staff", created_at: t(10), message: null }];
    tables.messages = [message("m1", 12), message("m0", 5), message("ma", 12, { source: "agent" }), message("mx", 12, { business_id: "b2" })];
  });

  it("accepts the owner's message in a chat waiting on this question, after the question", async () => {
    expect(await verifiedCandidate("b1", "r1", "m1")).toMatchObject({ messageId: "m1", conversationId: "c1" });
  });

  it("refuses another business's message, a message before the question, the Agent's, or a question this chat no longer waits on", async () => {
    expect(await verifiedCandidate("b1", "r1", "mx")).toBeNull();
    expect(await verifiedCandidate("b2", "r1", "m1")).toBeNull();
    expect(await verifiedCandidate("b1", "r1", "m0")).toBeNull();
    expect(await verifiedCandidate("b1", "r1", "ma")).toBeNull();
    expect(await verifiedCandidate("b1", "r2", "m1")).toBeNull();
    expect(await verifiedCandidate("b1", "r1", "missing")).toBeNull();
  });
});

describe("answer changes keep the source", () => {
  const source = { kind: "owner" as const, ref: "message:m1", capturedAt: t(20) };
  it("business scope: the knowledge entry records the message it came from", () => {
    const [save, answer] = answerRequestChanges({ requestId: "r1", scope: "business", answer: "300 lekë", question: "Sa kushton dërgesa?", source }, "k1");
    expect(save).toMatchObject({ type: "knowledge.save", newId: "k1", source });
    expect(answer).toMatchObject({ type: "knowledge_request.answer", scope: "business", knowledge: "k1" });
  });
  it("customer scope (the default) saves no knowledge: nothing becomes global", () => {
    const changes = answerRequestChanges({ requestId: "r1", scope: "customer", answer: "300 lekë", question: "Sa kushton dërgesa?", source }, "k1");
    expect(changes).toEqual([{ type: "knowledge_request.answer", id: "r1", scope: "customer", answer: "300 lekë" }]);
  });
});
