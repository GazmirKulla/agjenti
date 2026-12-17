import { beforeEach, expect, it, vi } from "vitest";
type State = { table: string; op: string; value: unknown; filters: Record<string, unknown>; columns: string };
type Rows = Record<string, (state: State) => unknown>;
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  access: vi.fn(),
  fetch: vi.fn(),
  record: vi.fn(),
  pause: vi.fn(),
  rows: {} as Rows,
  updates: [] as { table: string; value: unknown; filters: Record<string, unknown> }[],
  deletes: [] as { table: string; filters: Record<string, unknown> }[],
  reads: [] as State[],
}));
vi.mock("@/lib/tracking/system-events", async original => ({ ...await original<typeof import("@/lib/tracking/system-events")>(), recordSystem: mocks.record }));
vi.mock("@/lib/conversations/pause-reason", async original => ({ ...await original<typeof import("@/lib/conversations/pause-reason")>(), loadPauseReason: mocks.pause }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      const state: State = { table, op: "select", value: null, filters: {}, columns: "" };
      const data = () => (mocks.rows[table] ?? (() => null))(state);
      const builder: Record<string, unknown> = {
        select: (columns?: string) => { state.columns = columns ?? "*"; return builder; },
        eq: (key: string, value: unknown) => { state.filters[key] = value; return builder; },
        in: (key: string, value: unknown) => { state.filters[`in:${key}`] = value; return builder; },
        lt: (key: string, value: unknown) => { state.filters[`lt:${key}`] = value; return builder; },
        is: () => builder, order: () => builder, limit: () => builder,
        update: (value: unknown) => { state.op = "update"; state.value = value; return builder; },
        delete: () => { state.op = "delete"; return builder; },
        single: async () => { mocks.reads.push(state); return { data: data(), error: null }; },
        maybeSingle: async () => { mocks.reads.push(state); return { data: data(), error: null }; },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
          if (state.op === "update") mocks.updates.push({ table, value: state.value, filters: state.filters });
          if (state.op === "delete") mocks.deletes.push({ table, filters: state.filters });
          return Promise.resolve({ data: state.op === "select" ? data() : state.op === "update" && state.columns ? data() : null, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  }),
}));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: mocks.access }));
import { bookingTime, deliverMobileNotifications } from "./notifications";

const now = () => new Date().toISOString();
let event: Record<string, unknown>;
const delivery = (extra: Record<string, unknown> = {}) => ({ id: "delivery", event_id: "event", token: "ExpoPushToken[test]", attempts: 1, receipt_id: null, ...extra });
const statuses = () => mocks.updates.filter(u => u.table === "mobile_notification_deliveries").map(u => (u.value as { status: string }).status);
const sent = () => JSON.parse(mocks.fetch.mock.calls[0][1].body)[0];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updates.length = 0;
  mocks.deletes.length = 0;
  mocks.reads.length = 0;
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.rpc.mockResolvedValue({ data: [delivery()], error: null });
  mocks.access.mockResolvedValue({ business: { id: "business" } });
  mocks.pause.mockResolvedValue("handoff");
  event = { id: "event", user_id: "owner", business_id: "business", conversation_id: "conversation", subject_id: null, kind: "assistant", topic: "assistant", created_at: now() };
  mocks.rows = {
    // The stale sweep reads a list of old events (none by default); a delivery reads its own event.
    mobile_notification_events: s => (s.filters["lt:created_at"] ? [] : event),
    mobile_devices: () => ({ user_id: "owner" }),
    businesses: () => ({ slug: "one", timezone: "Europe/Tirane" }),
    assistant_conversations: () => ({ id: "conversation" }),
    mobile_notification_preferences: () => null,
  };
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [{ status: "ok", id: "receipt" }] }) });
});

it("never sends after business membership is revoked", async () => {
  mocks.access.mockResolvedValue(null);
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(statuses()).toEqual(["failed"]);
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "skipped", expect.objectContaining({ reason: "no_access" }));
});
it("never sends to a device that now belongs to another account", async () => {
  mocks.rows.mobile_devices = () => ({ user_id: "someone-else" });
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.access).not.toHaveBeenCalled();
});
it("sends references only for an Assistant reply, then waits for provider delivery receipts", async () => {
  await deliverMobileNotifications();
  expect(sent().data).toEqual({ eventId: "event", businessId: "business", conversationId: "conversation", kind: "assistant" });
  expect(sent().to).toBe("ExpoPushToken[test]");
  expect(mocks.updates).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ status: "receipt", receipt_id: "receipt" }) }));
});
it("keeps transient failures for retry without reporting delivery success", async () => {
  mocks.fetch.mockRejectedValue(Error("network"));
  await deliverMobileNotifications();
  expect(statuses()).toEqual(["pending"]);
  expect(mocks.record).not.toHaveBeenCalledWith("system.mobile_push", "delivered", expect.anything());
});
it("does not resend an accepted notification while checking its receipt", async () => {
  mocks.rpc.mockResolvedValue({ data: [delivery({ attempts: 2, receipt_id: "receipt" })], error: null });
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: { receipt: { status: "ok" } } }) });
  await deliverMobileNotifications();
  expect(mocks.fetch.mock.calls[0][0]).toContain("getReceipts");
  expect(statuses()).toEqual(["sent"]);
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "delivered", expect.objectContaining({ businessId: "business" }));
});
it("removes a device Expo no longer knows, and records it", async () => {
  mocks.rpc.mockResolvedValue({ data: [delivery({ receipt_id: "receipt" })], error: null });
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: { receipt: { status: "error", details: { error: "DeviceNotRegistered" } } } }) });
  await deliverMobileNotifications();
  expect(mocks.deletes).toContainEqual({ table: "mobile_devices", filters: { token: "ExpoPushToken[test]" } });
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "device_removed", expect.objectContaining({ ref: "delivery" }));
});
it("drops a notification older than six hours instead of sending it late", async () => {
  event.created_at = new Date(Date.now() - 7 * 3600_000).toISOString();
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(statuses()).toEqual(["failed"]);
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "expired", expect.objectContaining({ businessId: "business" }));
});
it.each([
  [{ ok: false, status: 401, json: async () => ({ errors: [{ code: "UNAUTHORIZED", message: "secret" }] }) }, "send:expo_unauthorized"],
  [{ ok: false, status: 503, json: async () => null }, "send:expo_server_error"],
  [{ ok: false, status: 429, json: async () => null }, "send:expo_rate_limited"],
  [{ ok: true, json: async () => ({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] }) }, "send:expo_push_too_many_experience_ids"],
  [{ ok: true, json: async () => ({ data: [{ status: "error", details: { error: "InvalidCredentials" } }] }) }, "send:expo_invalid_credentials"],
  [{ ok: true, json: async () => ({ data: [{ status: "error", details: { error: "MessageRateExceeded" } }] }) }, "send:expo_message_rate_exceeded"],
  [{ ok: true, json: async () => ({ data: [{ status: "ok" }] }) }, "send:expo_no_ticket_id"],
])("records Expo's own code when a push is refused, never its message or the token", async (reply, reason) => {
  mocks.fetch.mockResolvedValue(reply);
  await deliverMobileNotifications();
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "step_failed", expect.objectContaining({ reason }));
  expect(JSON.stringify(mocks.record.mock.calls)).not.toMatch(/secret|ExpoPushToken/);
  expect(statuses()).toEqual(["pending"]);
});
it("gives up after the last attempt instead of retrying forever", async () => {
  mocks.rpc.mockResolvedValue({ data: [delivery({ attempts: 8 })], error: null });
  mocks.fetch.mockRejectedValue(Error("network"));
  await deliverMobileNotifications();
  expect(statuses()).toEqual(["failed"]);
});
it("drops the whole stale backlog before claiming, so a new notification is not left behind it", async () => {
  mocks.rows.mobile_notification_events = s => (s.filters["lt:created_at"] ? [{ id: "old", business_id: "business" }] : event);
  mocks.rows.mobile_notification_deliveries = s => (s.op === "update" && (s.filters["in:event_id"] as string[] | undefined)?.includes("old") ? [{ id: "d-old", event_id: "old" }] : null);
  await deliverMobileNotifications();
  expect(mocks.updates[0]).toEqual(expect.objectContaining({ value: { status: "failed" }, filters: expect.objectContaining({ "in:event_id": ["old"] }) }));
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "expired", { businessId: "business", ref: "d-old" });
  expect(mocks.fetch).toHaveBeenCalled();
});

it("tells a new order by its number and total, read only within the event's business", async () => {
  event = { ...event, kind: "order", topic: "order", conversation_id: null, subject_id: "order-1" };
  mocks.rows.orders = s => (s.filters.business_id === "business" && s.filters.id === "order-1" ? { id: "order-1", order_number: 12, total_amount: 2500, currency: "ALL" } : null);
  await deliverMobileNotifications();
  expect(sent().title).toBe("Porosi e re");
  expect(sent().body).toMatch(/^Porosia nr\. 12 · 2.?500 ALL$/);
  expect(sent().data).toEqual({ eventId: "event", businessId: "business", kind: "order", subjectId: "order-1" });
});
it("sends nothing for an order that is gone", async () => {
  event = { ...event, kind: "order", topic: "order", conversation_id: null, subject_id: "order-1" };
  mocks.rows.orders = () => null;
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "skipped", expect.objectContaining({ reason: "order_not_needed" }));
});
it("tells a new booking at the business's own time, and says when it waits for confirmation", async () => {
  event = { ...event, kind: "booking", topic: "booking", conversation_id: null, subject_id: "booking-1" };
  mocks.rows.bookings = () => ({ id: "booking-1", service_name: "Prerje flokësh", starts_at: "2026-12-18T09:30:00Z", status: "pending" });
  await deliverMobileNotifications();
  expect(sent().title).toBe("Rezervim i ri për t'u konfirmuar");
  expect(sent().body).toContain("Prerje flokësh");
  expect(sent().body).toContain("10:30");
  expect(sent().data.subjectId).toBe("booking-1");
});
it("sends nothing for a booking cancelled before the push went out", async () => {
  event = { ...event, kind: "booking", topic: "booking", conversation_id: null, subject_id: "booking-1" };
  mocks.rows.bookings = () => ({ id: "booking-1", service_name: "x", starts_at: now(), status: "cancelled" });
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it("formats booking times on the business clock, summer and winter", () => {
  expect(bookingTime("2026-07-01T08:00:00Z", "Europe/Tirane")).toContain("10:00");
  expect(bookingTime("2026-01-15T08:00:00Z", "Europe/Tirane")).toContain("09:00");
  expect(bookingTime("2026-01-15T08:00:00Z", "Not/AZone")).toContain("09:00");
});

const handoff = () => {
  event = { ...event, kind: "handoff", topic: "handoff", conversation_id: null, subject_id: "chat-1" };
  mocks.rows.conversations = () => ({ id: "chat-1", status: "paused", participant_display_name: "Ana", participant_username: null });
};
it("tells staff why the Agent handed a conversation to them, opening that conversation", async () => {
  handoff();
  mocks.pause.mockResolvedValue("handoff_complaint");
  await deliverMobileNotifications();
  expect(sent().title).toBe("Agjenti ka nevojë për stafin");
  expect(sent().body).toBe("Ana: Agjenti ia kaloi bisedën stafit sepse klienti ka një ankesë.");
  expect(sent().data).toEqual({ eventId: "event", businessId: "business", kind: "handoff", conversationId: "chat-1", subjectId: "chat-1" });
  expect(mocks.pause).toHaveBeenCalledWith(expect.anything(), "business", "chat-1");
});
it.each(["staff_replied", "unrecorded"])("sends nothing when staff paused the conversation themselves (%s)", async (reason) => {
  handoff();
  mocks.pause.mockResolvedValue(reason);
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "skipped", expect.objectContaining({ reason: "handoff_not_needed" }));
});
it("sends nothing when the conversation was resumed before the push went out", async () => {
  handoff();
  mocks.rows.conversations = () => ({ id: "chat-1", status: "active" });
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it("retries when why the Agent stopped cannot be read, instead of guessing", async () => {
  handoff();
  mocks.pause.mockResolvedValue(null);
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(statuses()).toEqual(["pending"]);
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "step_failed", expect.objectContaining({ reason: expect.stringMatching(/^send:/) }));
});

it("respects the member's switch at send time, also for what was queued before it was turned off", async () => {
  event = { ...event, kind: "order", topic: "order", conversation_id: null, subject_id: "order-1" };
  mocks.rows.mobile_notification_preferences = s => (s.filters.user_id === "owner" && s.filters.business_id === "business" && s.filters.topic === "order" ? { enabled: false } : null);
  await deliverMobileNotifications();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(statuses()).toEqual(["failed"]);
  expect(mocks.record).toHaveBeenCalledWith("system.mobile_push", "muted", expect.objectContaining({ reason: "order" }));
});
it("a switch for another topic does not stop this one", async () => {
  mocks.rows.mobile_notification_preferences = s => (s.filters.topic === "order" ? { enabled: false } : null);
  await deliverMobileNotifications();
  expect(mocks.fetch).toHaveBeenCalled();
});
