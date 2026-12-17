import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  permitted: vi.fn(),
  from: vi.fn(),
  eq: vi.fn(),
  upsert: vi.fn(),
  owner: null as string | null,
  deleted: [] as string[],
}));
vi.mock("@/lib/auth/request", () => ({
  getRequestUser: mocks.user,
  permittedWrite: mocks.permitted,
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({ from: mocks.from }),
}));
import { POST } from "./route";
const req = (body: unknown) =>
  new Request("https://app.test/api/mobile/devices", {
    method: "POST",
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.permitted.mockReturnValue(true);
  mocks.owner = null;
  mocks.deleted = [];
  const chain = {
    eq: mocks.eq,
    maybeSingle: async () => ({ data: mocks.owner ? { user_id: mocks.owner } : null, error: null }),
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ error: null }).then(resolve),
  };
  mocks.eq.mockReturnValue(chain);
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.from.mockImplementation((table: string) => ({
    select: () => chain,
    delete: () => { mocks.deleted.push(table); return chain; },
    upsert: mocks.upsert,
  }));
});
it("does not allow cookie requests without CSRF checks", async () => {
  mocks.permitted.mockReturnValue(false);
  expect((await POST(req({}))).status).toBe(403);
  expect(mocks.from).not.toHaveBeenCalled();
});
it("rejects unauthenticated registrations", async () => {
  mocks.user.mockResolvedValue(null);
  expect((await POST(req({}))).status).toBe(401);
});
it("binds registration to server verified identity", async () => {
  const response = await POST(
    req({
      mode: "register",
      token: "ExpoPushToken[valid_token]",
      platform: "ios",
      user_id: "victim",
    }),
  );
  expect(response.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledWith(
    expect.objectContaining({ user_id: "owner" }),
  );
});
it("removes only the current user device", async () => {
  expect(
    (await POST(req({ mode: "remove", token: "ExpoPushToken[valid_token]" })))
      .status,
  ).toBe(200);
  expect(mocks.eq).toHaveBeenCalledWith("user_id", "owner");
});
it("rejects malformed tokens and unsupported platforms before writes", async () => {
  expect(
    (
      await POST(
        req({ mode: "register", token: "javascript:bad", platform: "ios" }),
      )
    ).status,
  ).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});

const register = () => POST(req({ mode: "register", token: "ExpoPushToken[valid_token]", platform: "ios" }));
it("registering again from the same account keeps what is queued for the device", async () => {
  mocks.owner = "owner";
  expect((await register()).status).toBe(200);
  expect(mocks.deleted).toEqual([]);
});
it("a device moving to another account drops what was queued for the previous one", async () => {
  mocks.owner = "previous";
  expect((await register()).status).toBe(200);
  expect(mocks.deleted).toEqual(["mobile_notification_deliveries"]);
  expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "owner" }));
});
