import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  owner: true, bookings: [] as unknown[], bound: [] as { id: string; flowLabel: string }[], deleted: [] as string[], stale: false,
}));
vi.mock("@/lib/team/service", () => ({ isOwner: () => Promise.resolve(m.owner) }));
vi.mock("@/lib/workflows/visual/bindings", () => ({ loadVisualBindings: () => Promise.resolve({ services: m.bound }) }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: vi.fn() }));
vi.mock("@/lib/actions/access", () => ({ requireActionAccess: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: string[] = [];
  let removing = false;
  const q: Record<string, unknown> = {};
  q.select = () => q; q.limit = () => q;
  q.eq = (column: string, value: string) => { filters.push(`${column}=${value}`); return q; };
  q.delete = () => { removing = true; return q; };
  q.then = (resolve: (v: unknown) => unknown) => {
    if (removing) { if (!m.stale) m.deleted.push(`${table}:${filters.join("&")}`); return Promise.resolve({ data: m.stale ? [] : [{ id: "x" }], error: null }).then(resolve); }
    return Promise.resolve({ data: table === "bookings" ? m.bookings : [], error: null }).then(resolve);
  };
  return q;
} }) }));
import { deleteBusinessService } from "./commands";

const business = { id: "53f4a562-15a9-41db-8d20-d73c6da946af" }, id = "e2d6dd69-ca41-4a26-ba45-4df308d3fb04", updatedAt = "2026-12-01T10:00:00Z";
const actor = { userId: "11111111-1111-4111-8111-111111111111", business } as Parameters<typeof deleteBusinessService>[0];
beforeEach(() => { m.owner = true; m.bookings = []; m.bound = []; m.deleted = []; m.stale = false; });

it("deletes the service as the owner saw it, in this business", async () => {
  expect(await deleteBusinessService(actor, { id, updatedAt })).toEqual({ success: "Shërbimi u fshi." });
  expect(m.deleted).toEqual([`booking_services:business_id=${business.id}&id=${id}&updated_at=${updatedAt}`]);
});

it("keeps a service with bookings, one with its own flow in the published process, and one that changed", async () => {
  m.bookings = [{ id: "b" }];
  expect(await deleteBusinessService(actor, { id, updatedAt })).toHaveProperty("error");
  m.bookings = []; m.bound = [{ id, flowLabel: "Konsulta" }];
  expect((await deleteBusinessService(actor, { id, updatedAt }) as { error: string }).error).toContain("Konsulta");
  expect(m.deleted).toEqual([]);
  m.bound = []; m.stale = true;
  expect(await deleteBusinessService(actor, { id, updatedAt })).toHaveProperty("error");
});

it("refuses staff who are not the owner and an id that is not a service id", async () => {
  m.owner = false;
  expect(await deleteBusinessService(actor, { id, updatedAt })).toHaveProperty("error");
  m.owner = true;
  expect(await deleteBusinessService(actor, { id: "x' or 1=1", updatedAt })).toHaveProperty("error");
  expect(m.deleted).toEqual([]);
});
