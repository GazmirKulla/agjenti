import { expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));
import { conversationLists, homeActions, homeOrder, homeSections, newestPerConversation } from "./work";
import { activationSwitchesFrom, automaticReadiness } from "@/lib/orchestration/automatic-process";
import type { InboxRow } from "@/lib/conversations/inbox-read";
import type { ShipmentView } from "@/lib/couriers/shipments";

const all = { inbox: true, orders: true, bookings: true };
const signals = (value: Partial<NonNullable<InboxRow["signals"]>> = {}) => ({ phone: false, email: false, orders: 0, customer: false, ...value });
const chat = (id: string, value: Partial<InboxRow> = {}): InboxRow => ({ id, channel: "instagram", status: "active", name: id, preview: "…", unread: 0,
  awaitingReply: false, signals: signals(), updatedAt: "2026-12-14T10:00:00Z", avatarUrl: null, pinned: false, ...value });

it("puts what the business works with after the agent and the waiting customers", () => {
  expect(homeSections(["products", "orders"], all)).toEqual(["agent", "waiting", "orders", "conversations"]);
  expect(homeSections(["services", "bookings"], all)).toEqual(["agent", "waiting", "bookings", "conversations"]);
  expect(homeSections(["orders", "bookings"], all)).toEqual(["agent", "waiting", "bookings", "orders", "conversations"]);
  expect(homeSections(["knowledge"], all)).toEqual(["agent", "waiting", "conversations"]);
});

it("leaves out what the person may not read, even when the business uses it", () => {
  expect(homeSections(["orders", "bookings"], { inbox: false, orders: false, bookings: true })).toEqual(["agent", "bookings"]);
});

it("does not repeat a waiting customer among the unanswered, and never guesses an unknown reply state", () => {
  const lists = conversationLists([chat("a", { awaitingReply: true }), chat("b", { awaitingReply: true }), chat("c", { awaitingReply: null })], new Set(["a"]), true);
  expect(lists.awaiting.map((row) => row.id)).toEqual(["b"]);
  expect(lists.latest.map((row) => row.id)).toEqual(["a", "b", "c"]);
});

it("lists who left a number without ordering; an email counts only where nothing is sold", () => {
  const rows = [chat("phone", { signals: signals({ phone: true }) }), chat("bought", { signals: signals({ phone: true, orders: 1 }) }),
    chat("email", { signals: signals({ email: true }) }), chat("unknown", { signals: null })];
  expect(conversationLists(rows, new Set(), true).contacts.map((row) => row.id)).toEqual(["phone"]);
  expect(conversationLists(rows, new Set(), false).contacts.map((row) => row.id)).toEqual(["phone", "email"]);
});

const row = (value = {}) => ({ id: "o1", order_number: 12, status: "confirmed", total_amount: 10, currency: "ALL", created_at: "2026-12-14T10:00:00Z", conversation_id: "c1",
  external_status: null, external_status_label: null, external_status_at: null, external_removed_at: null, delivery: { name: "Ana" },
  customers: { business_id: "b1", display_name: "Ana Test", username: null }, order_submissions: null, ...value });
const parcel = (value: Partial<ShipmentView>): ShipmentView => ({ provider: "elite_post", courier: "Elite Post", state: "created", trackingCode: "T", trackingUrl: null, cod: 0,
  currency: null, error: null, status: null, createdAt: "", events: [], ...value });

it("never names a customer that belongs to another business", () => {
  expect(homeOrder(row(), undefined, "b1", "/b/one").customer).toBe("Ana Test");
  expect(homeOrder(row({ customers: { business_id: "b2", display_name: "I huaj", username: null } }), undefined, "b1", "/b/one").customer).toBe("Ana");
});

it("says what is wrong with an order, and nothing for a parcel staff canceled", () => {
  expect(homeOrder(row(), undefined, "b1", "/b/one").problem).toBeNull();
  expect(homeOrder(row({ status: "failed", order_submissions: [{ rejection: { code: "out_of_stock" } }] }), undefined, "b1", "/b/one").problem).toContain("produkti ka mbaruar");
  expect(homeOrder(row({ status: "pending_reconciliation" }), undefined, "b1", "/b/one").problem).toBeTruthy();
  expect(homeOrder(row(), parcel({ state: "uncertain" }), "b1", "/b/one").problem).toBeTruthy();
  expect(homeOrder(row(), parcel({ state: "failed", error: "canceled_at_courier" }), "b1", "/b/one").problem).toBeNull();
});

it("keeps the website's and the courier's status in their own words", () => {
  expect(homeOrder(row(), undefined, "b1", "/b/one").status).toEqual({ label: "E konfirmuar", translate: true });
  expect(homeOrder(row(), parcel({ status: { id: 3, label: "Në rrugë", at: null } }), "b1", "/b/one").status).toEqual({ label: "Në rrugë", translate: false });
  expect(homeOrder(row({ external_status: "x", external_removed_at: "2026-12-14T10:00:00Z" }), undefined, "b1", "/b/one").status).toEqual({ label: "U fshi në web", translate: true });
});

it("shows the agent's newest reply of each conversation", () => {
  const rows = ["a", "a", "b", "a", "c", "d"].map((conversation_id, n) => ({ conversation_id, n }));
  expect(newestPerConversation(rows).map((row) => row.n)).toEqual([0, 2, 4]);
});

const facts = { modules: null, orderableProducts: true, bookingCalendar: true, bookableServices: true };
it("says what the agent does only for the modules the business works with", () => {
  const keys = (modules: string[], inbox = true) => homeActions(modules, automaticReadiness(facts), { products: 2, services: 1 }, inbox, "/b/one").map((action) => action.key);
  expect(keys(["products", "orders"])).toEqual(["products", "orders", "orderStatus", "handoff"]);
  expect(keys(["services", "bookings"])).toEqual(["services", "bookings", "bookingChanges", "handoff"]);
  expect(keys(["knowledge"], false)).toEqual([]);
});

it("gives the reason once for what is not ready, and who registers the order", () => {
  const actions = homeActions(["products", "orders", "bookings"], automaticReadiness({ ...facts, bookingCalendar: false, localOrders: false }), { products: 0, services: 0 }, true, "/b/one");
  expect(actions.map((action) => [action.key, action.ready, Boolean(action.note)])).toEqual([["products", false, true], ["orders", true, true], ["orderStatus", true, false], ["bookings", false, true], ["handoff", true, false]]);
  expect(actions.find((action) => action.key === "orders")!.note).toContain("stafi");
});

it("gives a switch to orders and bookings only, and says what happens when the owner switched one off", () => {
  const list = (now: typeof facts & { agentOrders?: boolean }) => homeActions(["products", "orders", "services", "bookings"], automaticReadiness(now), { products: 2, services: 1 }, true, "/b/one", activationSwitchesFrom(now));
  expect(list(facts).filter((action) => action.on !== undefined).map((action) => [action.key, action.on])).toEqual([["orders", true], ["bookings", true]]);
  const off = list({ ...facts, agentOrders: false, bookingCalendar: false });
  expect(off.filter((action) => action.on === false).map((action) => [action.key, action.ready, action.note?.startsWith("E fikur")])).toEqual([["orders", false, true], ["bookings", false, true]]);
  // Nothing to sell or book yet: the reason is shown instead of a switch.
  expect(list({ ...facts, orderableProducts: false, bookableServices: false }).some((action) => action.on !== undefined)).toBe(false);
});

it("says what is still passed to staff when that is switched off", () => {
  const handoff = (on: boolean) => homeActions([], automaticReadiness(facts), { products: 0, services: 0 }, true, "/b/one", { orders: null, bookings: null, handoff: { on } })[0];
  expect(handoff(true)).toMatchObject({ key: "handoff", on: true, ready: true, note: null });
  expect(handoff(false)).toMatchObject({ on: false, ready: false, note: expect.stringContaining("kërkon një person") });
});
