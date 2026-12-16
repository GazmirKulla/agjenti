import { beforeEach, expect, it, vi } from "vitest";
/**
 * P0.1 (docs/research/business-assistant-information-coverage-audit.md §17): the order search summary the Assistant
 * answers "how many" and "how much" from must count orders placed as the official metrics do (analytics orders.*,
 * Raportet's placedOrders, the briefing: confirmed + submitted), keep pending_reconciliation and orders not placed
 * apart, and never present stated order value as money paid. An explicit status search keeps counting that status.
 */
const m = vi.hoisted(() => ({ lines: [] as Record<string, unknown>[], total: 0, filters: [] as [string, unknown][], cap: 1000, reads: 0 }));
vi.mock("./access", () => ({ operationActor: async (businessId: string, userId: string) => ({ userId, business: { id: businessId } }) }));
vi.mock("./channel-health", () => ({ readChannelHealth: async () => [] }));
// Rows newest first by (created_at, id); a read returns at most m.cap rows (PostgREST max_rows) and continues after the
// keyset given in or(): what the real API does with these calls.
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const state = { limit: Infinity, after: null as null | { at: string; id: string }, page: false };
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => {
    if (state.page) return Promise.resolve({ data: m.lines.slice(0, 31), count: m.total, error: null }).then(resolve);
    m.reads++;
    const sorted = [...m.lines].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
    const after = state.after;
    const rest = after ? sorted.filter(l => String(l.created_at) < after.at || (l.created_at === after.at && String(l.id) < after.id)) : sorted;
    return Promise.resolve({ data: rest.slice(0, Math.min(state.limit, m.cap)), count: null, error: null }).then(resolve);
  } };
  for (const name of ["select", "ilike", "order", "returns"]) chain[name] = () => chain;
  chain.range = () => { state.page = true; return chain; };
  chain.limit = (n: number) => { state.limit = n; return chain; };
  chain.or = (filter: string) => { const [, at, id] = /created_at\.lt\."([^"]+)".*id\.lt\.([0-9a-f-]+)/.exec(filter)!; state.after = { at, id }; return chain; };
  chain.eq = (column: string, value: unknown) => { m.filters.push([column, value]); return chain; };
  return chain;
} }) }));
import { orderSummary, searchOperations } from "./search";

let seq = 0;
const line = (status: string | null, currency: string | null, total: number | string | null, created_at: string) => ({ id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`, status, currency, total_amount: total, created_at });
const mixed = [
  line("confirmed", "ALL", 1000, "2026-12-01T09:00:00Z"),
  line("submitted", "ALL", "2500.50", "2026-12-03T09:00:00Z"),
  line("submitted", "EUR", 40, "2026-12-05T09:00:00Z"),
  line("draft", "ALL", 9000, "2026-11-20T09:00:00Z"),
  line("failed", "ALL", 7000, "2026-12-10T09:00:00Z"),
  line("pending_reconciliation", "ALL", 300, "2026-12-11T09:00:00Z"),
  line("confirmed", "ALL", null, "2026-12-12T09:00:00Z"),
];
beforeEach(() => { m.lines = []; m.total = 0; m.filters = []; m.cap = 1000; m.reads = 0; });

it("counts and sums only orders placed, per currency, as the official order metrics do", () => {
  const s = orderSummary(mixed, true);
  expect(s.counts).toBe("placed");
  expect(s.counted).toBe(4);
  expect(s.byCurrency).toEqual({ ALL: { count: 3, amount: 3500.5, withoutAmount: 1 }, EUR: { count: 1, amount: 40 } });
  // The date span is of the orders counted: neither the older draft nor the later failed order moves it.
  expect(s.firstAt).toBe("2026-12-01T09:00:00Z");
  expect(s.lastAt).toBe("2026-12-12T09:00:00Z");
});

it("keeps every status visible and reports what it left out apart", () => {
  const s = orderSummary(mixed, true);
  expect(s.read).toBe(7);
  expect(s.byStatus).toEqual({ confirmed: 2, submitted: 2, draft: 1, failed: 1, pending_reconciliation: 1 });
  expect(s.apart).toEqual({ pending_reconciliation: 1, not_placed: 2 });
});

it("treats a status outside the contract (cancelled, refunded, partly paid) as not placed, never as an order counted", () => {
  const s = orderSummary([line("submitted", "ALL", 100, "2026-12-01T09:00:00Z"), line("cancelled", "ALL", 50, "2026-12-02T09:00:00Z"),
    line("refunded", "ALL", 60, "2026-12-02T09:00:00Z"), line("partially_paid", "ALL", 70, "2026-12-02T09:00:00Z"), line(null, null, null, "2026-12-02T09:00:00Z")], true);
  expect(s.counted).toBe(1);
  expect(s.byCurrency).toEqual({ ALL: { count: 1, amount: 100 } });
  expect(s.apart).toEqual({ pending_reconciliation: 0, not_placed: 4 });
});

it("says its amounts are stated order value: payments, outstanding amounts and revenue are not recorded", () => {
  expect(orderSummary(mixed, true).value).toMatch(/not recorded/);
  expect(orderSummary(mixed, true).value).toMatch(/paid/);
});

it("counts the asked status when the search names one (an explicit search for drafts or failed orders)", () => {
  const drafts = orderSummary(mixed.filter(l => l.status === "draft"), true, "draft");
  expect(drafts).toMatchObject({ counts: "draft", counted: 1, byCurrency: { ALL: { count: 1, amount: 9000 } } });
  expect(drafts.apart).toBeUndefined();
});

it("never mixes currencies and keeps an order without a currency apart", () => {
  const s = orderSummary([line("submitted", "ALL", 100, "2026-12-01T09:00:00Z"), line("submitted", "EUR", 100, "2026-12-01T09:00:00Z"), line("submitted", null, 5, "2026-12-01T09:00:00Z")], true);
  expect(s.byCurrency).toEqual({ ALL: { count: 1, amount: 100 }, EUR: { count: 1, amount: 100 }, unknown: { count: 1, amount: 5 } });
});

it("searchOperations: the summary is over every match, says when it could not read them all, and keeps an explicit status filter", async () => {
  m.lines = mixed; m.total = 7;
  const all = await searchOperations("b", "u", { kind: "order" }) as { total: number; summary: ReturnType<typeof orderSummary> };
  expect(all.total).toBe(7);
  expect(all.summary).toMatchObject({ complete: true, counts: "placed", counted: 4 });
  m.total = 9000; // more matches than were read
  expect(((await searchOperations("b", "u", { kind: "order" })) as { summary: { complete: boolean } }).summary.complete).toBe(false);
  m.lines = mixed.filter(l => l.status === "failed"); m.total = 1; m.filters = [];
  const failed = await searchOperations("b", "u", { kind: "order", status: "failed" }) as { summary: ReturnType<typeof orderSummary> };
  expect(m.filters).toContainEqual(["status", "failed"]);
  expect(failed.summary).toMatchObject({ counts: "failed", counted: 1 });
});

const many = (n: number) => Array.from({ length: n }, (_, i) => line(i % 5 === 4 ? "draft" : "submitted", "ALL", 10, new Date(Date.UTC(2026, 0, 1) + Math.floor(i / 3) * 3_600_000).toISOString()));

it("reads past the API's row cap page by page, so 2,500 matching orders are all counted, ties in time included", async () => {
  m.lines = many(2500); m.total = 2500;
  const result = await searchOperations("b", "u", { kind: "order" }) as { summary: ReturnType<typeof orderSummary> };
  expect(m.reads).toBe(3);
  expect(result.summary).toMatchObject({ complete: true, read: 2500, counted: 2000, byCurrency: { ALL: { count: 2000, amount: 20000 } }, apart: { not_placed: 500 } });
  expect(result.summary.partial).toBeUndefined();
});

it("past its limit, or under a lower row cap than expected, says in words that the totals are not the business's", async () => {
  m.lines = many(6000); m.total = 6000;
  const capped = await searchOperations("b", "u", { kind: "order" }) as { summary: ReturnType<typeof orderSummary> };
  expect(capped.summary).toMatchObject({ complete: false, read: 5000 });
  expect(capped.summary.partial).toMatch(/newest 5000 .* not the business's totals/);
  m.lines = many(1500); m.total = 1500; m.cap = 500;
  const lower = await searchOperations("b", "u", { kind: "order" }) as { summary: ReturnType<typeof orderSummary> };
  expect(lower.summary).toMatchObject({ complete: false, read: 500 });
});
