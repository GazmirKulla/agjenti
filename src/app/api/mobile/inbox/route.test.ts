import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ identity: vi.fn(), access: vi.fn(), rpc: vi.fn(), rows: vi.fn(), conversation: vi.fn(), messages: vi.fn(), orders: vi.fn(), used: vi.fn(), waiting: vi.fn() }));
vi.mock("@/lib/knowledge/requests", () => ({ waitingConversations: m.waiting }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: m.identity }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: m.access }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ service: true, rpc: m.used }) }));
vi.mock("@/lib/conversations/inbox-read", async (original) => ({
  ...await original<typeof import("@/lib/conversations/inbox-read")>(),
  loadInboxPage: m.rows, loadThreadConversation: m.conversation, loadThreadPage: m.messages, loadCustomerOrders: m.orders,
}));
import { GET as list } from "./route";
import { GET as thread } from "./[conversationId]/route";
import { InboxReadError } from "@/lib/conversations/inbox-read";

const business = "10000000-0000-4000-8000-000000000001";
const conversationId = "20000000-0000-4000-8000-000000000001";
const req = (path = "/api/mobile/inbox?slug=shop") => new Request(`https://agjenti.test${path}`, { headers: { authorization: "Bearer token" } });
const ctx = (id = conversationId) => ({ params: Promise.resolve({ conversationId: id }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.identity.mockResolvedValue({ user: { id: "user" }, db: { rpc: m.rpc } });
  m.access.mockResolvedValue({ business: { id: business } });
  m.rpc.mockResolvedValue({ data: true, error: null });
  m.rows.mockResolvedValue({ rows: [{ id: conversationId, name: "Ana" }], next: null });
  m.conversation.mockResolvedValue({ id: conversationId, name: "Ana", handle: "@ana", status: "active", channel: "whatsapp", last_inbound_at: null, customer: null });
  m.messages.mockResolvedValue({ messages: [], older: null });
  m.orders.mockResolvedValue([]);
  m.used.mockResolvedValue({ data: ["products", "knowledge"], error: null });
  m.waiting.mockResolvedValue(new Map([[conversationId, null]]));
});

describe("native inbox access", () => {
  it("reads the list for the verified member of the requested business only", async () => {
    const response = await list(req());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ businessId: business, conversations: [{ id: conversationId, name: "Ana" }], next: null, filters: ["awaiting", "orders", "lead"] });
    expect(m.access).toHaveBeenCalledWith("user", "shop");
    expect(m.rpc).toHaveBeenCalledWith("current_user_module_allowed", { p_business: business, p_module: "inbox" });
    expect(m.rows).toHaveBeenCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null });
  });
  it("refuses missing identity, foreign businesses and a disabled inbox module before reading", async () => {
    m.identity.mockResolvedValueOnce(null);
    expect((await list(req())).status).toBe(401);
    m.access.mockResolvedValueOnce(null);
    expect((await list(req())).status).toBe(403);
    m.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await thread(req(), ctx())).status).toBe(403);
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    expect((await list(req())).status).toBe(503);
    expect(m.rows).not.toHaveBeenCalled();
    expect(m.conversation).not.toHaveBeenCalled();
  });
  it("returns 404 for a malformed id or a conversation outside the business", async () => {
    expect((await thread(req(), ctx("not-a-uuid"))).status).toBe(404);
    expect(m.identity).not.toHaveBeenCalled();
    m.conversation.mockResolvedValueOnce(null);
    expect((await thread(req(), ctx())).status).toBe(404);
    expect(m.messages).not.toHaveBeenCalled();
  });
  it("reads the next page of the list and older messages from opaque cursors", async () => {
    const cursor = `2026-11-13T10:00:00.000Z|${conversationId}`;
    m.rows.mockResolvedValueOnce({ rows: [], next: null });
    await list(req(`/api/mobile/inbox?slug=shop&before=${encodeURIComponent(cursor)}`));
    expect(m.rows).toHaveBeenCalledWith({ service: true, rpc: m.used }, business, { before: { at: "2026-11-13T10:00:00.000Z", id: conversationId }, limit: undefined, query: null });
    await thread(req(`/api/mobile/inbox/${conversationId}?slug=shop&before=${encodeURIComponent(cursor)}&limit=20`), ctx());
    expect(m.messages).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, conversationId, { before: { at: "2026-11-13T10:00:00.000Z", id: conversationId }, limit: 20, sharedPosts: true });
    // A malformed cursor reads the first page instead of reaching the query.
    await list(req("/api/mobile/inbox?slug=shop&before=x),or(id.neq.0"));
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null });
  });
  it("narrows by a known filter and channel, and ignores anything else", async () => {
    await list(req("/api/mobile/inbox?slug=shop&filter=orders&channel=whatsapp"));
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null, filter: "orders", channel: "whatsapp" });
    await list(req("/api/mobile/inbox?slug=shop&filter=owner"));
    expect(m.waiting).toHaveBeenCalledWith(business);
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null, filter: "owner", ids: [conversationId] });
    await list(req("/api/mobile/inbox?slug=shop&filter=completed&channel=x),or(id.neq.0"));
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null });
  });
  it("reads only the conversations pinned to Home when asked", async () => {
    await list(req("/api/mobile/inbox?slug=shop&pinned=1"));
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null, pinned: true });
    await list(req("/api/mobile/inbox?slug=shop&pinned=yes"));
    expect(m.rows).toHaveBeenLastCalledWith({ service: true, rpc: m.used }, business, { before: null, limit: undefined, query: null });
  });
  it("still lists conversations when what the business sells cannot be read", async () => {
    m.used.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    const response = await list(req());
    expect(response.status).toBe(200);
    expect((await response.json()).filters).toEqual(["awaiting", "contact"]);
  });
  it("reports a controlled failure when reads fail", async () => {
    m.rows.mockRejectedValueOnce(new InboxReadError("list_unavailable"));
    expect((await list(req())).status).toBe(503);
  });
  it("passes only https attachments and the reply window to the app", async () => {
    m.conversation.mockResolvedValueOnce({ id: conversationId, name: "Ana", handle: "@ana", status: "active", channel: "instagram", last_inbound_at: new Date(Date.now() - 2 * 864e5).toISOString(), customer: null });
    m.messages.mockResolvedValueOnce({ older: null, messages: [{ id: "m1", direction: "inbound", source: "customer", body: null, created_at: "2026-11-08T10:00:00Z", delivery_status: null, delivery_error: null, transport_request_id: null,
      media: [{ kind: "image", sourceUrl: "https://cdn.test/a.jpg" }, { kind: "image", sourceUrl: "javascript:alert(1)" }, { kind: "document", sourceUrl: "http://cdn.test/b.pdf" },
        { kind: "share", sourceUrl: "https://cdn.test/reel.mp4", metadata: { instagramAttachmentType: "ig_reel" } }] }] });
    const body = await (await thread(req(), ctx())).json();
    expect(body.conversation.replyWindow).toBe("human_agent");
    expect(body.messages[0].attachments).toEqual([
      { kind: "image", url: "https://cdn.test/a.jpg", filename: null, caption: null, type: null, post: null },
      // The app labels shared items by the channel's own type.
      { kind: "share", url: "https://cdn.test/reel.mp4", filename: null, caption: null, type: "ig_reel", post: null },
    ]);
    expect(m.messages).toHaveBeenCalledWith({ service: true, rpc: m.used }, business, conversationId, { before: null, limit: undefined, sharedPosts: true });
  });
  it("shares customer details and orders only for a customer of this business", async () => {
    m.conversation.mockResolvedValueOnce({ id: conversationId, name: "Ana", handle: "@ana", status: "active", channel: "whatsapp", last_inbound_at: null, customer_id: "c1", participant_display_name: "Ana P",
      customer: { business_id: business, display_name: "Ana Kola", username: "ana", phone: "+355 69", created_at: "2026-01-02T00:00:00Z" } });
    m.orders.mockResolvedValueOnce([{ id: "o1", status: "confirmed", total_amount: 20, currency: "EUR", created_at: "2026-11-01T00:00:00Z" }]);
    const body = await (await thread(req(), ctx())).json();
    expect(m.orders).toHaveBeenCalledWith({ service: true, rpc: m.used }, business, "c1");
    expect(body.customer).toEqual({ linked: true, name: "Ana Kola", phone: "+355 69", since: "2026-01-02T00:00:00Z" });
    expect(body.orders).toEqual([{ id: "o1", status: "confirmed", total: 20, currency: "EUR", createdAt: "2026-11-01T00:00:00Z" }]);
    m.conversation.mockResolvedValueOnce({ id: conversationId, name: "Ana", handle: "@ana", status: "active", channel: "whatsapp", last_inbound_at: null, customer_id: null, participant_display_name: "Ana P", customer: null });
    const unlinked = await (await thread(req(), ctx())).json();
    expect(unlinked.customer).toEqual({ linked: false, name: "Ana P", phone: null, since: null });
  });
});
