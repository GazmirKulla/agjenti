import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  bearer: vi.fn(),
  permitted: vi.fn(),
  access: vi.fn(),
  upsert: vi.fn(),
  rows: [] as { topic: string; enabled: boolean }[],
  filters: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/auth/request", () => ({ getRequestUser: mocks.user, bearerToken: mocks.bearer, permittedWrite: mocks.permitted }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: mocks.access }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    from: () => {
      const filters: Record<string, unknown> = {};
      mocks.filters.push(filters);
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: mocks.rows, error: null }).then(resolve),
      };
      return { ...chain, upsert: mocks.upsert };
    },
  }),
}));
import { GET, POST } from "./route";

const get = (slug = "one") => GET(new Request(`https://app.test/api/mobile/notification-preferences?slug=${slug}`));
const post = (body: unknown) => POST(new Request("https://app.test/api/mobile/notification-preferences", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = [];
  mocks.filters.length = 0;
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.bearer.mockReturnValue("token");
  mocks.permitted.mockReturnValue(true);
  mocks.access.mockResolvedValue({ business: { id: "business" } });
  mocks.upsert.mockResolvedValue({ error: null });
});

it("shows every topic on until the member switches one off", async () => {
  mocks.rows = [{ topic: "order", enabled: false }, { topic: "booking", enabled: true }];
  const response = await get();
  expect(await response.json()).toEqual({ topics: { order: false, booking: true, handoff: true, assistant: true, notice: true } });
  expect(mocks.filters[0]).toEqual({ user_id: "owner", business_id: "business" });
});
it("requires the app's sign-in and membership of the business", async () => {
  mocks.bearer.mockReturnValue(null);
  expect((await get()).status).toBe(401);
  mocks.bearer.mockReturnValue("token");
  mocks.user.mockResolvedValue(null);
  expect((await get()).status).toBe(401);
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.access.mockResolvedValue(null);
  expect((await get("other")).status).toBe(403);
  expect((await post({ slug: "other", topic: "order", enabled: false })).status).toBe(403);
  expect(mocks.upsert).not.toHaveBeenCalled();
});
it("saves one switch for the signed-in member and the business the server resolved, never ids from the body", async () => {
  const response = await post({ slug: "one", topic: "handoff", enabled: false, user_id: "someone", business_id: "elsewhere" });
  expect(response.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "owner", business_id: "business", topic: "handoff", enabled: false }));
});
it.each([
  [{ slug: "one", topic: "everything", enabled: false }],
  [{ slug: "one", topic: "order", enabled: "no" }],
  [{ slug: "", topic: "order", enabled: true }],
])("refuses an unknown topic or value", async (body) => {
  expect((await post(body)).status).toBe(400);
  expect(mocks.upsert).not.toHaveBeenCalled();
});
it("refuses cookie writes without the CSRF check", async () => {
  mocks.permitted.mockReturnValue(false);
  expect((await post({ slug: "one", topic: "order", enabled: false })).status).toBe(403);
});
it("does not claim a change that was not saved", async () => {
  mocks.upsert.mockResolvedValue({ error: { code: "500" } });
  const response = await post({ slug: "one", topic: "order", enabled: false });
  expect(response.status).toBe(503);
});
