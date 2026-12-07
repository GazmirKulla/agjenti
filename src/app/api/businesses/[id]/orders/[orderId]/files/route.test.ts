import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ confirm: vi.fn(), order: null as unknown, point: "unchanged" }));
vi.mock("@/lib/conversations/transport-access", () => ({
  isTransportId: (v: string) => /^[0-9a-f-]{36}$/.test(v),
  transportAccess: async () => ({ db: { from: () => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: m.order, error: null }) };
    return q;
  } } }),
}));
vi.mock("@/lib/orders/website-sync", () => ({ syncWebsiteOrderTracked: async (...args: unknown[]) => {
  const read = await m.confirm(...args);
  return { read, point: read.ok ? m.point : read.gone ? "removed" : "unread" };
} }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/integrations/zana", () => ({ sendExternalOrderFiles: vi.fn() }));

import { GET } from "./route";

const business = "11111111-1111-4111-8111-111111111111", order = "22222222-2222-4222-8222-222222222222";
const get = async () => (await GET(new Request("https://app.test/files"), { params: Promise.resolve({ id: business, orderId: order }) })) as Response;

beforeEach(() => {
  m.confirm.mockReset();
  m.order = { id: order, conversation_id: null, external_system: "external", external_order_id: "ord_1", order_items: [] };
});

it("opening an order reads the website and says so when the website has deleted it", async () => {
  m.confirm.mockResolvedValueOnce({ ok: false, gone: true });
  expect(await (await get()).json()).toMatchObject({ sent: true, removed: true });
  expect(m.confirm).toHaveBeenCalledWith(expect.anything(), business, "ord_1", false);

  m.confirm.mockResolvedValueOnce({ ok: false, gone: false });
  const unread = await (await get()).json();
  expect(unread).not.toHaveProperty("removed");
  expect(unread.error).toBeTruthy();

  m.confirm.mockResolvedValueOnce({ ok: true, view: { status: "pending", items: [] } });
  expect(await (await get()).json()).toMatchObject({ sent: true, items: [] });
});

it("tells the page to show the order again when the website's changes were kept just now", async () => {
  m.point = "synced";
  m.confirm.mockResolvedValueOnce({ ok: true, view: { status: "pending", items: [] } });
  expect(await (await get()).json()).toMatchObject({ sent: true, updated: true });
  m.point = "unchanged";
  m.confirm.mockResolvedValueOnce({ ok: true, view: { status: "pending", items: [] } });
  expect(await (await get()).json()).not.toHaveProperty("updated");
});
