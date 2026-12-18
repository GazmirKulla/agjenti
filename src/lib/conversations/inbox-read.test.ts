import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadInboxPage, parseCursor } from "./inbox-read";

const business = "10000000-0000-4000-8000-000000000001";
const ids = ["20000000-0000-4000-8000-000000000001", "20000000-0000-4000-8000-000000000002", "20000000-0000-4000-8000-000000000003"];

function conversation(id: string, unread = 1) {
  return {
    id, channel: "instagram", status: "active", last_message_preview: "Hi", last_message_at: "2026-11-15T10:00:00Z",
    unread_count: unread, participant_display_name: null, participant_username: "ana", customers: null,
  };
}

/** A fake client: the list query returns `rows`; the signals RPC returns `signals`. */
function fakeDb(rows: ReturnType<typeof conversation>[], signals: { data: unknown; error: unknown }) {
  const filters: [string, unknown][] = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "or", "is", "lt", "order"]) query[method] = () => query;
  query.eq = (column: string, value: unknown) => (filters.push([column, value]), query);
  query.limit = () => Promise.resolve({ data: rows, error: null });
  const rpc = vi.fn().mockResolvedValue(signals);
  return { db: { from: () => query, rpc } as unknown as SupabaseClient, rpc, filters };
}

const signal = (id: string, extra: Record<string, unknown> = {}) => ({
  conversation_id: id, last_customer_at: "2026-11-15T09:00:00Z", last_reply_at: null,
  has_phone: false, has_email: false, order_count: 0, customer_linked: false, ...extra,
});

describe("Inbox list reply state and indicators", () => {
  it("counts a later business reply (agent, panel, Instagram app or imported) as answered", async () => {
    const { db, rpc } = fakeDb(ids.map((id) => conversation(id)), {
      error: null,
      data: [
        signal(ids[0], { last_reply_at: "2026-11-15T09:05:00Z" }), // replied from the Instagram app after the customer
        signal(ids[1], { last_reply_at: "2026-11-15T08:00:00Z" }), // customer wrote again after the reply
        signal(ids[2], { last_customer_at: null, last_reply_at: "2026-11-15T08:00:00Z" }), // business opened the chat
      ],
    });
    const { rows } = await loadInboxPage(db, business);
    expect(rpc).toHaveBeenCalledWith("inbox_row_signals", { p_business: business, p_conversations: ids });
    expect(rows.map((row) => [row.awaitingReply, row.unread])).toEqual([[false, 0], [true, 1], [false, 0]]);
  });

  it("passes contact, order and customer indicators through as validated values", async () => {
    const { db } = fakeDb([conversation(ids[0])], {
      error: null,
      data: [signal(ids[0], { has_phone: true, has_email: true, order_count: 2, customer_linked: true })],
    });
    const [row] = (await loadInboxPage(db, business)).rows;
    expect(row.signals).toEqual({ phone: true, email: true, orders: 2, customer: true });
  });

  it("ignores signals for conversations outside the page and unknown values", async () => {
    const foreign = "30000000-0000-4000-8000-000000000009";
    const { db, filters } = fakeDb([conversation(ids[0])], {
      error: null,
      data: [signal(foreign, { has_phone: true }), signal(ids[0], { order_count: -3 })],
    });
    const [row] = (await loadInboxPage(db, business)).rows;
    expect(filters).toContainEqual(["business_id", business]);
    expect(row.signals).toEqual({ phone: false, email: false, orders: 0, customer: false });
  });

  it("still lists conversations when the signals cannot be read, without claiming a reply state", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db } = fakeDb([conversation(ids[0], 1)], { data: null, error: { message: "function missing" } });
    const [row] = (await loadInboxPage(db, business)).rows;
    expect(row).toMatchObject({ awaitingReply: null, signals: null, unread: 1 });
    warn.mockRestore();
  });

  it("does not call the signals read for an empty page", async () => {
    const { db, rpc } = fakeDb([], { data: [], error: null });
    expect((await loadInboxPage(db, business)).rows).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("Inbox filters", () => {
  const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  /** `total` conversations, newest first, read one page at a time as the database would. */
  function pagedDb(total: number, extra: (n: number) => Record<string, unknown> | null) {
    const all = Array.from({ length: total }, (_, n) => ({ ...conversation(id(n)), last_message_at: new Date(Date.parse("2026-11-15T10:00:00Z") - n * 1000).toISOString() }));
    const scopes: [string, unknown][] = [];
    const db = {
      from: () => {
        let start = 0;
        const query: Record<string, unknown> = {};
        for (const method of ["select", "order"]) query[method] = () => query;
        query.eq = query.in = (column: string, value: unknown) => (scopes.push([column, value]), query);
        query.or = (text: string) => (start = all.findIndex(row => text.includes(`id.lt.${row.id}`)) + 1, query);
        query.limit = (n: number) => Promise.resolve({ data: all.slice(start, start + n), error: null });
        return query;
      },
      rpc: vi.fn(async (_: string, args: { p_conversations: string[] }) => ({ error: null,
        data: args.p_conversations.flatMap(c => { const more = extra(Number(c.slice(-12))); return more ? [signal(c, more)] : []; }) })),
    };
    return { db: db as unknown as SupabaseClient, scopes, rpc: db.rpc };
  }

  it("finds orders beyond the first page, without gaps or repeats between pages", async () => {
    const { db } = pagedDb(350, n => ({ order_count: n % 50 === 49 ? 1 : 0 }));
    const first = await loadInboxPage(db, business, { filter: "orders", limit: 4 });
    expect(first.rows.map(row => row.id)).toEqual([49, 99, 149, 199].map(id));
    const second = await loadInboxPage(db, business, { filter: "orders", limit: 4, before: parseCursor(first.next) });
    expect(second.rows.map(row => row.id)).toEqual([249, 299, 349].map(id));
    expect(second.next).toBeNull();
  });

  it("keeps conversations without a delivered reply, and those with a phone or an email", async () => {
    const { db } = pagedDb(4, n => ({ last_reply_at: n === 1 ? "2026-11-15T09:05:00Z" : null, has_phone: n === 2, has_email: n === 3 }));
    expect((await loadInboxPage(db, business, { filter: "awaiting" })).rows.map(row => row.id)).toEqual([0, 2, 3].map(id));
    expect((await loadInboxPage(db, business, { filter: "contact" })).rows.map(row => row.id)).toEqual([2, 3].map(id));
  });

  it("keeps those that left a phone number but have no order, and not an email alone", async () => {
    const { db } = pagedDb(4, n => ({ has_phone: n === 1 || n === 2, has_email: n === 3, order_count: n === 2 ? 1 : 0 }));
    expect((await loadInboxPage(db, business, { filter: "lead" })).rows.map(row => row.id)).toEqual([1].map(id));
  });

  it("stops after a bounded search and says where to go on", async () => {
    const { db, rpc } = pagedDb(1200, () => ({}));
    const page = await loadInboxPage(db, business, { filter: "orders" });
    expect(page.rows).toEqual([]);
    expect(rpc).toHaveBeenCalledTimes(10);
    expect(parseCursor(page.next)?.id).toBe(id(999));
  });

  it("fails instead of claiming there are none when the signals cannot be read", async () => {
    await expect(loadInboxPage(pagedDb(3, () => null).db, business, { filter: "orders" })).rejects.toMatchObject({ code: "list_unavailable" });
  });

  it("reads the owner's waiting conversations by id within the business, and nothing when none wait", async () => {
    const { db, scopes } = pagedDb(2, () => ({}));
    await loadInboxPage(db, business, { filter: "owner", ids: [id(1)], channel: "instagram" });
    expect(scopes).toEqual(expect.arrayContaining([["business_id", business], ["id", [id(1)]], ["channel", "instagram"]]));
    expect(await loadInboxPage(db, business, { filter: "owner", ids: [] })).toEqual({ rows: [], next: null });
  });
});
