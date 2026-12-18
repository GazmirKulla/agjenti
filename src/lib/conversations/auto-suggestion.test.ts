import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ results: {} as Record<string, { data: unknown; error: unknown }>, inserts: [] as unknown[], insertError: null as unknown, filters: [] as string[] }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    from(table: string) {
      const result = () => db.results[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {
        select: () => chain, order: () => chain, limit: () => chain,
        eq: (column: string, value: unknown) => { db.filters.push(`${table}.${column}=${String(value)}`); return chain; },
        maybeSingle: () => Promise.resolve(result()),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
        insert: (rows: unknown) => { db.inserts.push(rows); return Promise.resolve({ error: db.insertError }); },
      };
      return chain;
    },
  }),
}));
import { autoRefusal, autoSuggestionEnabled, autoSuggestionState, claimAutoSuggestion } from "./auto-suggestion";

const BIZ = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-12-18T12:00:00Z");
const customer = { id: "m9", direction: "inbound", source: "customer", customer_deleted_at: null, created_at: "2026-12-18T11:59:00Z" };
const ok = { enabled: true, status: "paused", channel: "whatsapp", newest: customer, basedOn: "m9", attempted: false, now };

describe("autoSuggestionEnabled: only the businesses named, fails closed", () => {
  it("is off unset, empty, for any word, and on only for a listed id", () => {
    expect(autoSuggestionEnabled(BIZ, undefined)).toBe(false);
    expect(autoSuggestionEnabled(BIZ, "")).toBe(false);
    expect(autoSuggestionEnabled(BIZ, "all")).toBe(false);
    expect(autoSuggestionEnabled(BIZ, "on")).toBe(false);
    expect(autoSuggestionEnabled(BIZ, ` other , ${BIZ} `)).toBe(true);
    expect(autoSuggestionEnabled("33333333-3333-4333-8333-333333333333", BIZ)).toBe(false);
  });
});

describe("autoRefusal: deterministic eligibility, no reading of the text", () => {
  it("allows a paused conversation whose newest message is the customer's, seen by the composer, never asked before", () => {
    expect(autoRefusal(ok)).toBeNull();
  });
  it("refuses when disabled or the Agent is answering", () => {
    expect(autoRefusal({ ...ok, enabled: false })).toBe("disabled");
    expect(autoRefusal({ ...ok, status: "active" })).toBe("not_paused");
  });
  it("refuses when the business already answered (any outbound newest, the owner's included) or the message was deleted", () => {
    expect(autoRefusal({ ...ok, newest: { ...customer, direction: "outbound", source: "staff" } })).toBe("not_awaiting");
    expect(autoRefusal({ ...ok, newest: { ...customer, direction: "outbound", source: "agent" } })).toBe("not_awaiting");
    expect(autoRefusal({ ...ok, newest: { ...customer, customer_deleted_at: "2026-12-18T11:59:30Z" } })).toBe("not_awaiting");
    expect(autoRefusal({ ...ok, newest: null })).toBe("not_awaiting");
  });
  it("refuses an Instagram chat whose reply window has closed", () => {
    expect(autoRefusal({ ...ok, channel: "instagram", newest: { ...customer, created_at: "2026-12-10T11:00:00Z" } })).toBe("window_closed");
    expect(autoRefusal({ ...ok, channel: "instagram" })).toBeNull();
  });
  it("refuses a composer that saw an older message, and a state already asked for", () => {
    expect(autoRefusal({ ...ok, basedOn: "m8" })).toBe("stale");
    expect(autoRefusal({ ...ok, attempted: true })).toBe("already_attempted");
  });
});

describe("autoSuggestionState: once per conversation state, from records that outlive the page", () => {
  const prev = process.env.INBOX_AUTO_SUGGESTION;
  beforeEach(() => {
    process.env.INBOX_AUTO_SUGGESTION = BIZ;
    db.results = { conversations: { data: { status: "paused", channel: "whatsapp" }, error: null },
      messages: { data: { ...customer, created_at: new Date().toISOString() }, error: null },
      reply_suggestions: { data: [], error: null }, capability_events: { data: [], error: null } };
    db.inserts = []; db.insertError = null; db.filters = [];
    return () => { process.env.INBOX_AUTO_SUGGESTION = prev; };
  });

  it("allows a fresh state, reading only this business's conversation", async () => {
    expect(await autoSuggestionState(BIZ, "c1", "m9")).toEqual({ refusal: null, newestId: "m9" });
    for (const table of ["conversations", "messages", "reply_suggestions", "capability_events"]) expect(db.filters).toContain(`${table}.business_id=${BIZ}`);
    expect(db.filters).toContain("capability_events.ref=m9");
    expect(db.filters).toContain("reply_suggestions.based_on=m9");
  });
  it("refuses once a suggestion exists for the state (manual or automatic, used, dismissed, empty or expired)", async () => {
    db.results.reply_suggestions = { data: [{ id: "s1" }], error: null };
    expect((await autoSuggestionState(BIZ, "c1", "m9")).refusal).toBe("already_attempted");
  });
  it("refuses once an automatic request was marked for the state, also when it failed and stored nothing", async () => {
    db.results.capability_events = { data: [{ id: 1 }], error: null };
    expect((await autoSuggestionState(BIZ, "c1", "m9")).refusal).toBe("already_attempted");
  });
  it("refuses when the records cannot be read, and without reading anything when disabled", async () => {
    db.results.capability_events = { data: null, error: { code: "x" } };
    expect((await autoSuggestionState(BIZ, "c1", "m9")).refusal).toBe("unavailable");
    process.env.INBOX_AUTO_SUGGESTION = "";
    db.filters = [];
    expect((await autoSuggestionState(BIZ, "c1", "m9")).refusal).toBe("disabled");
    expect(db.filters).toEqual([]);
  });
  it("writes the mark as codes with the message id, and reports a failed write", async () => {
    expect(await claimAutoSuggestion(BIZ, "c1", "m9")).toBe(true);
    expect(db.inserts[0]).toEqual([expect.objectContaining({ business_id: BIZ, capability: "customer.reply_suggestion_auto", point: "requested",
      outcome: "entry", conversation_id: "c1", ref: "m9" })]);
    db.insertError = { code: "x" };
    expect(await claimAutoSuggestion(BIZ, "c1", "m9")).toBe(false);
  });
});
