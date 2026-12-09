import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttentionItem } from "./attention-model";

const m = vi.hoisted(() => ({ identity: vi.fn(), access: vi.fn(), thread: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: m.identity }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: m.access }));
vi.mock("@/lib/conversations/participant-avatar", () => ({ participantAvatarUrl: (business: string, chat: string, path: string | null) => path ? `/avatar/${business}/${chat}` : null }));
vi.mock("@/lib/conversations/inbox-read", async original => ({ ...await original<typeof import("@/lib/conversations/inbox-read")>(), loadThreadMessages: m.thread }));
import { describeSpeakers, describeSubjects, loadAttentionDetail } from "./attention-subjects";
import { attentionFingerprint } from "./attention";

type Row = Record<string, unknown>;
/** Rows by table; eq and in filter them as PostgREST would, so another business's rows never match. */
function database(tables: Record<string, Row[]>, failing = "") {
  const reads: { table: string; filters: [string, string, unknown][] }[] = [];
  const db = {
    rpc: m.rpc,
    from(table: string) {
      const filters: [string, string, unknown][] = [];
      reads.push({ table, filters });
      const rows = () => (tables[table] ?? []).filter(row => filters.every(([op, key, value]) =>
        op === "eq" ? row[key] === value : (value as unknown[]).includes(row[key])));
      const result = () => ({ data: failing === table ? null : rows(), error: failing === table ? { message: "down" } : null });
      const query = {
        select: () => query, order: () => query, limit: () => query,
        eq: (key: string, value: unknown) => { filters.push(["eq", key, value]); return query; },
        in: (key: string, value: unknown[]) => { filters.push(["in", key, value]); return query; },
        maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return query;
    },
  };
  return { db: db as unknown as SupabaseClient, reads };
}

const chat = (id: string, extra: Row = {}) => ({ id, business_id: "tenant", channel: "instagram", customer_id: null, participant_username: null,
  participant_display_name: null, participant_avatar_path: null, participant_avatar_checked_at: null, last_message_preview: null, lead_interest: null, customers: null, ...extra });
const item = (kind: AttentionItem["kind"], prefix: string, objectId: string): AttentionItem => ({ id: `${prefix}:${objectId}`, kind, title: "t", detail: "d",
  href: "/b/shop/x", action: "Hap", evidence: { objectId, since: "2026-12-06T08:00:00Z" } });
const lead = "11111111-1111-4111-8111-111111111111", waiting = "22222222-2222-4222-8222-222222222222",
  order = "33333333-3333-4333-8333-333333333333", foreign = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  vi.clearAllMocks();
  m.access.mockResolvedValue({ business: { id: "tenant", slug: "shop" } });
  m.rpc.mockResolvedValue({ data: true, error: null });
});

it("names who each detector item is about, with the message, the interest and the order", async () => {
  const { db, reads } = database({
    conversations: [
      chat(lead, { customer_id: "c1", participant_display_name: "Arta K.", participant_username: "arta.k", participant_avatar_path: "p.jpg", lead_interest: "Pyet për madhësinë 50×70", last_message_preview: "A e keni më të madhe?" }),
      chat(waiting, { participant_username: "besi_d", last_message_preview: "Sa kushton dërgesa?" }),
    ],
    orders: [
      { id: order, business_id: "tenant", order_number: 41, status: "confirmed", total_amount: 4500, currency: "ALL", conversation_id: waiting, customer_id: null, created_at: "2026-11-28T10:00:00Z", customers: { display_name: "Besi Dervishi", username: null }, order_items: [{ quantity: 2, position: 0, products: { name: "Puzzle" } }, { quantity: 1, position: 1, products: { name: "Kornizë" } }] },
      { id: "o-old", business_id: "tenant", order_number: 7, status: "submitted", total_amount: 900, currency: "ALL", conversation_id: lead, customer_id: "c1", created_at: "2026-11-01T10:00:00Z", customers: null, order_items: [] },
    ],
  });
  const items = [item("waiting_lead", "lead", lead), item("unanswered_customer", "unanswered", waiting), item("stalled_order", "order", order)];
  const described = await describeSubjects(db, "tenant", items);
  expect(described[0].subject).toEqual({ name: "Arta K.", username: "arta.k", channel: "instagram", avatarUrl: `/avatar/tenant/${lead}`, conversationId: lead,
    preview: "A e keni më të madhe?", interest: "Pyet për madhësinë 50×70", order: { id: "o-old", number: 7, status: "submitted", total: 900, currency: "ALL", items: 0 } });
  // No display name: the account name stands in, never an empty heading.
  expect(described[1].subject).toMatchObject({ name: "besi_d", preview: "Sa kushton dërgesa?", order: undefined });
  expect(described[2].subject).toMatchObject({ name: "Besi Dervishi", username: "besi_d", conversationId: waiting, order: { number: 41, items: 3, total: 4500 } });
  for (const read of reads) expect(read.filters).toContainEqual(["eq", "business_id", "tenant"]);
});

it("keeps each item's identity, so describing it never re-notifies or reopens a dismissal", async () => {
  const { db } = database({ conversations: [chat(lead, { participant_display_name: "Arta" })] });
  const before = item("waiting_lead", "lead", lead);
  const [after] = await describeSubjects(db, "tenant", [before]);
  expect(after.subject?.name).toBe("Arta");
  expect(after.id).toBe(before.id);
  expect(attentionFingerprint(after)).toBe(attentionFingerprint(before));
});

it("leaves an item with its own text when its rows belong to another business or cannot be read", async () => {
  const other = database({ conversations: [{ ...chat(lead, { participant_display_name: "Tjetër" }), business_id: "other" }] });
  expect((await describeSubjects(other.db, "tenant", [item("waiting_lead", "lead", lead)]))[0].subject).toBeUndefined();
  const down = database({ conversations: [chat(lead)] }, "conversations");
  const items = [item("waiting_lead", "lead", lead)];
  expect(await describeSubjects(down.db, "tenant", items)).toEqual(items);
  // Items that are not about a customer or an order are not read for.
  const legacy = database({});
  await describeSubjects(legacy.db, "tenant", [{ id: "knowledge-review", kind: "knowledge_review", title: "t", detail: "d", href: "/b/shop", action: "a" }]);
  expect(legacy.reads).toHaveLength(0);
});

it("reads an opened item's latest messages only for a conversation of this business", async () => {
  const { db } = database({ conversations: [chat(lead), { ...chat(foreign), business_id: "other" }] });
  m.identity.mockResolvedValue({ db, user: { id: "owner" } });
  m.thread.mockResolvedValue([
    { id: "m1", direction: "inbound", source: "customer", body: "Përshëndetje", media: null, customer_deleted_at: null, created_at: "2026-12-06T08:00:00Z" },
    { id: "m2", direction: "outbound", source: "agent", body: "Si mund t'ju ndihmoj?", media: null, customer_deleted_at: null, created_at: "2026-12-06T08:01:00Z" },
    { id: "m3", direction: "outbound", source: "staff", body: "", media: [{ type: "image" }], customer_deleted_at: null, created_at: "2026-12-06T08:02:00Z" },
    { id: "m4", direction: "inbound", source: "customer", body: "x", media: null, customer_deleted_at: "2026-12-06T09:00:00Z", created_at: "2026-12-06T08:03:00Z" },
  ]);
  const detail = await loadAttentionDetail("shop", `lead:${lead}`);
  expect(m.thread).toHaveBeenCalledWith(db, "tenant", lead, 4);
  expect(detail.messages.map(({ from, media, deleted }) => ({ from, media, deleted }))).toEqual([
    { from: "customer", media: false, deleted: false }, { from: "agent", media: false, deleted: false },
    { from: "staff", media: true, deleted: false }, { from: "customer", media: false, deleted: true }]);
  await expect(loadAttentionDetail("shop", `unanswered:${foreign}`)).rejects.toMatchObject({ status: 404 });
});

it("refuses an id the detectors never make, and an order without the orders module", async () => {
  const { db, reads } = database({ orders: [{ id: order, business_id: "tenant", conversation_id: null, order_items: [] }] });
  m.identity.mockResolvedValue({ db, user: { id: "owner" } });
  for (const id of ["knowledge-review", `lead:${lead}' or 1=1`, `booking:${lead}`]) await expect(loadAttentionDetail("shop", id)).rejects.toMatchObject({ status: 400 });
  expect(reads).toHaveLength(0);
  m.rpc.mockImplementation(async (_: string, args: { p_module: string }) => ({ data: args.p_module !== "orders", error: null }));
  await expect(loadAttentionDetail("shop", `order:${order}`)).rejects.toMatchObject({ status: 403 });
  m.rpc.mockResolvedValue({ data: true, error: null });
  expect(await loadAttentionDetail("shop", `order:${order}`)).toEqual({ messages: [], order: { lines: [] } });
  m.access.mockResolvedValue(null);
  await expect(loadAttentionDetail("shop", `lead:${lead}`)).rejects.toMatchObject({ status: 403 });
});

it("names who said each finding quote, only from this business's conversations", async () => {
  const mine = "11111111-1111-4111-8111-111111111111", theirs = "33333333-3333-4333-8333-333333333333";
  const { db, reads } = database({ conversations: [
    chat(mine, { participant_display_name: "Ana Hoxha", participant_username: "ana.h", participant_avatar_path: "a.jpg" }),
    { ...chat(theirs, { participant_display_name: "Other" }), business_id: "elsewhere" },
  ] });
  const speakers = await describeSpeakers(db, "tenant", [mine, mine, theirs]);
  expect(speakers.get(mine)).toEqual({ name: "Ana Hoxha", username: "ana.h", channel: "instagram", avatarUrl: `/avatar/tenant/${mine}` });
  expect(speakers.has(theirs)).toBe(false);
  expect(reads[0].filters).toContainEqual(["eq", "business_id", "tenant"]);
  await expect(describeSpeakers(database({}, "conversations").db, "tenant", [mine])).rejects.toBeTruthy();
  expect((await describeSpeakers(db, "tenant", [])).size).toBe(0);
});
