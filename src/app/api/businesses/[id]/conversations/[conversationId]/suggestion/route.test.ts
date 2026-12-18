import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ access: vi.fn(), suggest: vi.fn(), latest: vi.fn() }));
vi.mock("@/lib/conversations/transport-access", async (original) => ({
  ...(await original<typeof import("@/lib/conversations/transport-access")>()), transportAccess: m.access,
}));
vi.mock("@/lib/conversations/reply-suggestion", () => ({ suggestReply: m.suggest, latestValidSuggestion: m.latest }));
vi.mock("@/lib/ai/usage", () => ({ attributeAiUsage: () => undefined, meteredRoute: <T,>(handler: T) => handler }));
vi.mock("@/lib/tracking/ai-workload", () => ({ withAiWorkload: (_: string, work: () => unknown) => work() }));
import { GET, POST } from "./route";

const BIZ = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: BIZ, conversationId: CONV }) };
const req = (method: string) => new Request(`https://app.test/api/businesses/${BIZ}/conversations/${CONV}/suggestion`, { method });
beforeEach(() => { vi.clearAllMocks(); m.access.mockResolvedValue({ userId: "u", db: {} }); });

it("GET gives the stored valid suggestion with its business and conversation, and never generates", async () => {
  m.latest.mockResolvedValue({ id: "s1", reply: "Po.", basedOn: "m1", action: "order", unanswered: true });
  const res = await GET(req("GET"), ctx);
  expect(await res.json()).toEqual({ suggestion: { id: "s1", reply: "Po.", basedOn: "m1", action: "order", unanswered: true, businessId: BIZ, conversationId: CONV } });
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(m.latest).toHaveBeenCalledWith(BIZ, CONV);
  expect(m.suggest).not.toHaveBeenCalled();
});

it("GET answers none when nothing valid is stored or the read fails, and refuses non-members before reading", async () => {
  m.latest.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down"));
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null });
  expect(await (await GET(req("GET"), ctx)).json()).toEqual({ suggestion: null });
  m.access.mockResolvedValue(null);
  expect((await GET(req("GET"), ctx)).status).toBe(403);
  expect(m.latest).toHaveBeenCalledTimes(2);
});

it("POST runs one generation for concurrent requests on the same conversation, then a new one when asked again", async () => {
  let finish!: (value: unknown) => void;
  m.suggest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = POST(req("POST"), ctx), second = POST(req("POST"), ctx);
  await vi.waitFor(() => expect(m.suggest).toHaveBeenCalledTimes(1));
  finish({ suggestion: { reply: "Po.", action: null, unanswered: null, basedOn: "m1", id: "s1" } });
  const bodies = await Promise.all([(await first).json(), (await second).json()]);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(m.suggest).toHaveBeenCalledTimes(1);
  m.suggest.mockResolvedValueOnce({ suggestion: { reply: "Po!", action: null, unanswered: null, basedOn: "m1", id: "s2" } });
  expect(await (await POST(req("POST"), ctx)).json()).toMatchObject({ id: "s2" });
  expect(m.suggest).toHaveBeenCalledTimes(2);
});
