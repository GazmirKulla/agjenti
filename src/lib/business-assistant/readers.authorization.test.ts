import { beforeEach, expect, it, vi } from "vitest";

/**
 * Step 1a readers under the real authorization contracts: ownerAccess, requireBusinessAccess / listMemberships,
 * operationActor and configurationActor run unchanged. Only the database is in memory, and its two module functions
 * answer as production defines them (2026-12-11):
 *   current_user_module_allowed = (is_business_member(b) or is_platform_admin()) and business_module_allowed(b, m)
 *   business_module_allowed     = the business exists and m is one of the platform's modules
 * business_users.role is 'owner' or 'staff' (check constraint). A staff member is a member: the panel's pages and the
 * readers let them read; only owner-scoped configuration refuses them.
 */
const db = vi.hoisted(() => ({
  user: null as string | null,
  tables: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as string[],
}));
const MODULES = ["dashboard", "inbox", "activity", "reports", "products", "services", "orders", "bookings", "calendar", "catalogs", "leads", "customers",
  "agents", "knowledge", "workflows", "sources", "channels", "instagram", "whatsapp", "settings"];

function from(table: string) {
  const filters: [string, string, unknown][] = [];
  const rows = () => (db.tables[table] ?? []).filter(row => filters.every(([op, key, value]) =>
    op === "eq" ? row[key] === value : op === "in" ? (value as unknown[]).includes(row[key]) : true));
  const query: Record<string, unknown> = {};
  for (const name of ["select", "order", "limit", "or", "neq", "gte", "is"]) query[name] = () => query;
  query.eq = (key: string, value: unknown) => { filters.push(["eq", key, value]); return query; };
  query.in = (key: string, value: unknown[]) => { filters.push(["in", key, value]); return query; };
  for (const name of ["insert", "update", "upsert", "delete"]) query[name] = () => { db.writes.push(`${table}.${name}`); throw new Error("reader_wrote"); };
  query.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null });
  query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve);
  return query;
}
const isAdmin = (user: string | null) => (db.tables.platform_admins ?? []).some(r => r.user_id === user);
const isMember = (business: unknown, user: string | null) => isAdmin(user) || (db.tables.business_users ?? []).some(r => r.business_id === business && r.user_id === user);
const exists = (business: unknown) => (db.tables.businesses ?? []).some(r => r.id === business);
const client = () => ({
  from,
  auth: { getUser: async () => ({ data: { user: db.user ? { id: db.user } : null }, error: null }) },
  rpc: async (name: string, args: { p_business: string; p_module: string }) => {
    if (name === "current_user_module_allowed")
      return { data: isMember(args.p_business, db.user) && exists(args.p_business) && MODULES.includes(args.p_module), error: null };
    db.writes.push(`rpc.${name}`);
    throw new Error("unexpected_rpc");
  },
});
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => client() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => client() }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: async () => null }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/ai/usage", async original => ({ ...await original<typeof import("@/lib/ai/usage")>(), attributeAiUsage: () => undefined }));

import { configurationActor } from "@/lib/actions/operations/access";
import { newReaderTurn, runReader } from "./readers";
import type { Access } from "./ticket";

const A = "a0000000-0000-4000-8000-00000000000a", B = "b0000000-0000-4000-8000-00000000000b", ORDER = "c0000000-0000-4000-8000-00000000000c";
let n = 0;
/** A fresh person per test: the membership reads are cached per user id. */
const person = () => `d0000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const access = (user: string, business = A, slug = "a-store", modules = ["inbox", "orders"]): Access => ({ userId: user, businessId: business, modules, catalogSource: "internal",
  session: { slug, request: new Request(`https://agjenti.app/api/business-assistant?slug=${slug}`) } });
const read = (who: Access, kind: string, args: unknown = {}) => { db.user = who.userId; return runReader(who, kind, args, newReaderTurn()); };

beforeEach(() => {
  db.writes = [];
  db.tables = {
    businesses: [
      { id: A, name: "A", slug: "a-store", catalog_source: "internal", auto_reply: true, attention_understanding: false },
      { id: B, name: "B", slug: "b-store", catalog_source: "internal", auto_reply: true, attention_understanding: false },
    ],
    business_users: [], platform_admins: [], business_slug_aliases: [],
    orders: [{ business_id: A, id: ORDER, order_number: 7, status: "submitted", total_amount: 900, currency: "ALL", created_at: "2026-12-08T09:00:00Z", updated_at: null,
      conversation_id: null, external_system: null, external_order_id: null, external_status: null, external_status_label: null, external_status_at: null,
      external_removed_at: null, fulfillment: null, payment: null, order_items: [{ quantity: 1, position: 0, products: { name: "Puzzle" } }] }],
    order_changes: [],
  };
});
const join = (user: string, business: string, role: "owner" | "staff") => db.tables.business_users.push({ business_id: business, user_id: user, role });

it("lets a staff member read what the panel shows them, as an owner does", async () => {
  const staff = person(), owner = person();
  join(staff, A, "staff"); join(owner, A, "owner");
  for (const who of [staff, owner]) {
    // Authorized, then the producer switch answers: the access check passed.
    expect(await read(access(who), "understanding")).toMatchObject({ status: "switched_off" });
    expect(await read(access(who), "order_detail", { order_number: 7 })).toMatchObject({ status: "read", facts: [{ class: "verified", values: { number: 7 } }] });
  }
  expect(db.writes).toEqual([]);
});

it("keeps owner-only configuration refused for staff: reading does not widen what staff may change", async () => {
  const staff = person(), owner = person();
  join(staff, A, "staff"); join(owner, A, "owner");
  db.user = staff;
  await expect(configurationActor(A, staff)).rejects.toThrow(/pronari/);
  db.user = owner;
  await expect(configurationActor(A, owner)).resolves.toMatchObject({ userId: owner });
});

it("refuses a person whose membership was removed, for every kind of reader", async () => {
  const gone = person();
  expect(await read(access(gone), "understanding")).toMatchObject({ status: "denied" });
  expect(await read(access(gone), "order_detail", { order_number: 7 })).toMatchObject({ status: "denied" });
});

it("refuses a staff member of one business reading another through its slug or its order", async () => {
  const staff = person();
  join(staff, A, "staff");
  expect(await read(access(staff, A, "b-store"), "understanding")).toMatchObject({ status: "denied" });
  // Business B in the access (as if the model or a client named it): operationActor finds no membership there.
  expect(await read(access(staff, B, "b-store"), "order_detail", { order_number: 7 })).toMatchObject({ status: "denied" });
});

it("refuses a different signed-in person than the one the request was authorized for", async () => {
  const staff = person(), other = person();
  join(staff, A, "staff"); join(other, A, "staff");
  const who = access(staff);
  db.user = other;
  expect(await runReader(who, "understanding", {}, newReaderTurn())).toMatchObject({ status: "denied" });
  expect(await runReader(who, "order_detail", { order_number: 7 }, newReaderTurn())).toMatchObject({ status: "denied" });
});

it("reads nothing from a section hidden in the business's workspace, for staff and owner alike", async () => {
  const staff = person();
  join(staff, A, "staff");
  expect(await read(access(staff, A, "a-store", ["inbox"]), "order_detail", { order_number: 7 })).toMatchObject({ status: "module_off", reason: "orders" });
});
