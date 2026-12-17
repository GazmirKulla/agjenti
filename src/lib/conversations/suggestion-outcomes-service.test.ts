import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const calls: { table: string; filters: [string, string, unknown][]; range: [number, number] | null }[] = [];

/** A minimal PostgREST-like builder over in-memory rows: eq, in, gte, order, limit, range. */
function from(table: string) {
  const call = { table, filters: [] as [string, string, unknown][], range: null as [number, number] | null };
  const orders: string[] = []; let limit = Infinity;
  const builder = {
    select: () => builder,
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), builder),
    in: (c: string, v: unknown[]) => (call.filters.push(["in", c, v]), builder),
    gte: (c: string, v: unknown) => (call.filters.push(["gte", c, v]), builder),
    order: (c: string) => (orders.push(c), builder),
    limit: (n: number) => ((limit = n), builder),
    range: (a: number, b: number) => ((call.range = [a, b]), builder),
    then: (resolve: (v: unknown) => void) => {
      calls.push(call);
      let rows = (tables[table] ?? []).filter(r => call.filters.every(([op, c, v]) =>
        op === "eq" ? r[c] === v : op === "in" ? (v as unknown[]).includes(r[c]) : String(r[c]) >= String(v)));
      rows = [...rows].sort((a, b) => { for (const o of orders) { const d = String(a[o]).localeCompare(String(b[o])); if (d) return d; } return 0; });
      rows = call.range ? rows.slice(call.range[0], call.range[1] + 1) : rows.slice(0, limit);
      resolve({ data: rows, error: null });
    },
  };
  return builder;
}
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from }) }));

const { loadSuggestionOutcomes } = await import("./suggestion-outcomes-service");
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const msg = (i: number, business: string, conversation: string, minutesAgo: number, body = "Po."): Row =>
  ({ id: `m${String(i).padStart(6, "0")}`, business_id: business, conversation_id: conversation, direction: "outbound", source: "staff", sent_via: null, delivery_status: "sent", body, created_at: ago(minutesAgo) });

beforeEach(() => { calls.length = 0; for (const k of Object.keys(tables)) delete tables[k]; });

describe("loadSuggestionOutcomes", () => {
  it("returns counts only (no message or suggestion text) and keeps one business's read inside it", async () => {
    tables.reply_suggestions = [
      { id: "s1", business_id: "b1", conversation_id: "c1", reply: "Çmimi është 1200 ALL.", created_at: ago(600) },
      { id: "s2", business_id: "b2", conversation_id: "c2", reply: "Po.", created_at: ago(600) },
    ];
    tables.messages = [msg(1, "b1", "c1", 590, "Çmimi është 1200 ALL."), msg(2, "b2", "c2", 590)];
    const report = await loadSuggestionOutcomes(30, "b1");
    expect(report.available && report.summary.total).toBe(1);
    expect(report.available && report.summary.outcomes.exact).toBe(1);
    const text = JSON.stringify(report);
    expect(text).not.toContain("Çmimi");
    expect(text).not.toContain("Po.");
    for (const c of calls) expect(c.filters).toContainEqual(["eq", "business_id", "b1"]);
  });

  it("reads every page of messages in a fixed order", async () => {
    tables.reply_suggestions = [{ id: "s1", business_id: "b1", conversation_id: "c1", reply: "Jo.", created_at: ago(1000) }];
    // 2,500 customer messages long before, then the owner's reply inside the window of a later suggestion.
    tables.messages = Array.from({ length: 2500 }, (_, i) => ({ ...msg(i, "b1", "c1", 2000 - i * 0.1) }));
    tables.messages.push(msg(99999, "b1", "c1", 995));
    const report = await loadSuggestionOutcomes(30, null);
    expect(report.available && report.summary.outcomes).toMatchObject({ different: 1 });
    expect(calls.filter(c => c.table === "messages").every(c => c.range !== null)).toBe(true);
  });

  it("a capped read is marked truncated and never turns unobserved time into a no-reply", async () => {
    // Over the message page cap in one conversation: the reply after the last page read is not seen.
    tables.reply_suggestions = [{ id: "s1", business_id: "b1", conversation_id: "c1", reply: "Po.", created_at: ago(20_000) }];
    tables.messages = Array.from({ length: 10_500 }, (_, i) => ({ ...msg(i, "b1", "c1", 30_000 - i * 0.001), direction: "outbound", source: "staff", delivery_status: "failed" }));
    const report = await loadSuggestionOutcomes(30, null);
    expect(report.available && report.truncated).toBe(true);
    expect(report.available && report.summary.outcomes.no_reply).toBe(0);
    expect(report.available && report.summary.outcomes.window_open).toBe(1);
  });
});
