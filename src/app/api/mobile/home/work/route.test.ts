import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ identity: vi.fn(), access: vi.fn(), work: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/auth/read-client", () => ({ authenticatedReadClient: mocks.identity }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: mocks.access }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: vi.fn().mockResolvedValue({ source: "legacy", enabledModules: [] }) }));
vi.mock("@/lib/home/work", () => ({ loadHomeWork: mocks.work }));
import { GET } from "./route";

const business = { id: "b1", slug: "one", auto_reply: true };
const get = (headers?: HeadersInit) => GET(new Request("https://app.test/api/mobile/home/work?slug=one&businessId=attacker", { headers }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.identity.mockResolvedValue({ user: { id: "owner" }, db: { rpc: mocks.rpc } });
  mocks.access.mockResolvedValue({ business });
  mocks.work.mockResolvedValue({ sections: ["agent"], unavailable: [] });
});

it("refuses a signed-out person and a business they do not belong to, without reading it", async () => {
  mocks.identity.mockResolvedValueOnce(null);
  expect((await get()).status).toBe(401);
  mocks.access.mockResolvedValueOnce(null);
  expect((await get()).status).toBe(403);
  expect(mocks.work).not.toHaveBeenCalled();
});

it("passes on only the modules the person may read in the verified business", async () => {
  mocks.rpc.mockImplementation(async (_name: string, { p_module }: { p_module: string }) => ({ data: p_module === "orders", error: null }));
  const response = await get();
  expect(mocks.rpc).toHaveBeenCalledWith("current_user_module_allowed", { p_business: "b1", p_module: "inbox" });
  expect(mocks.work.mock.calls[0][2]).toEqual({ inbox: false, orders: true, bookings: false });
  expect((await response.json()).businessId).toBe("b1");
  expect(response.headers.get("cache-control")).toContain("no-store");
});

it("shows nothing when the permission cannot be checked", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "down" } });
  expect((await get()).status).toBe(503);
  expect(mocks.work).not.toHaveBeenCalled();
});

it("translates Agjenti's own labels and leaves the courier's words", async () => {
  const order = { id: "o1", problem: null };
  mocks.work.mockResolvedValue({ sections: ["orders"], unavailable: [], orders: { problems: { total: 0, rows: [] },
    latest: [{ ...order, status: { label: "E konfirmuar", translate: true } }, { ...order, status: { label: "E konfirmuar", translate: false } }] } });
  const { orders } = await (await get({ "x-agjenti-language": "en" })).json();
  expect(orders.latest.map((o: { status: string }) => o.status)).toEqual(["Confirmed", "E konfirmuar"]);
});
