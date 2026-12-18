import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ access: vi.fn(), record: vi.fn(), found: { data: { id: "x" } as unknown, error: null as unknown }, filters: [] as [string, unknown][] }));
vi.mock("@/lib/conversations/transport-access", async (original) => ({
  ...(await original<typeof import("@/lib/conversations/transport-access")>()), transportAccess: m.access,
}));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.record }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => {
  const query = { select: () => query, eq: (column: string, value: unknown) => { m.filters.push([column, value]); return query; }, maybeSingle: async () => m.found };
  return { from: () => query };
} }));
import { POST } from "./route";

const BIZ = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const SUG = "33333333-3333-4333-8333-333333333333";
const ctx = { params: Promise.resolve({ id: BIZ, conversationId: CONV }) };
const call = (body: unknown) => POST(new Request("https://app.test/x", { method: "POST", body: JSON.stringify(body) }), ctx);
beforeEach(() => { vi.clearAllMocks(); m.filters.length = 0; m.access.mockResolvedValue({ userId: "u", db: {} }); m.found = { data: { id: SUG }, error: null }; });

it("records each interaction as a code on this business's suggestion, without its text", async () => {
  for (const event of ["displayed", "accepted", "dismissed"]) expect((await call({ suggestionId: SUG, event })).status).toBe(200);
  expect(m.filters).toEqual(expect.arrayContaining([["id", SUG], ["business_id", BIZ], ["conversation_id", CONV]]));
  expect(m.record.mock.calls.map(c => c[0][0])).toEqual(["displayed", "accepted", "dismissed"].map(point => ({
    businessId: BIZ, capability: "customer.reply_suggestion_use", point, mode: "live", conversationId: CONV, ref: SUG })));
});

it("records nothing for a suggestion of another business or conversation, an unknown event or a non-member", async () => {
  m.found = { data: null, error: null };
  expect((await call({ suggestionId: SUG, event: "accepted" })).status).toBe(404);
  expect((await call({ suggestionId: SUG, event: "sent" })).status).toBe(400);
  expect((await call({ suggestionId: "s1", event: "accepted" })).status).toBe(400);
  m.access.mockResolvedValue(null);
  expect((await call({ suggestionId: SUG, event: "accepted" })).status).toBe(403);
  expect(m.record).not.toHaveBeenCalled();
});
