import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: async () => ({ data: m.data, error: null }) }) }));
import { loadBusinessReport } from "./service";

const day = (d: string, extra: Record<string, number> = {}) => ({ day: d, inbound: 3, aiReplies: 2, orders: 8, bookings: 1, customers: 1, ...extra });
beforeEach(() => { m.data = null; });

it("reads orders placed, the shared definition, when the function gives them for every day", async () => {
  m.data = { ordersDefinition: "placed", timezone: "Europe/Tirane", generatedAt: "2026-12-12T10:00:00Z", aiMessagesThisPeriod: 4,
    days: [day("2026-12-11", { placedOrders: 5, ordersAwaitingReconciliation: 1, ordersNotPlaced: 2 }), day("2026-12-12", { placedOrders: 0, ordersAwaitingReconciliation: 0, ordersNotPlaced: 8 })] };
  const report = await loadBusinessReport("b", 1);
  expect(report.ordersDefinition).toBe("placed");
  expect(report.days.map(d => d.orders)).toEqual([5, 0]);
  expect(report.days[0]).toMatchObject({ ordersAwaitingReconciliation: 1, ordersNotPlaced: 2 });
});

it("an older function (records created, every status) keeps its meaning and its name", async () => {
  m.data = { timezone: "Europe/Tirane", days: [day("2026-12-12")] };
  const report = await loadBusinessReport("b", 1);
  expect(report.ordersDefinition).toBe("recorded");
  expect(report.days[0].orders).toBe(8);
  // A partial answer (one day without the new keys) is not mixed with the other definition.
  m.data = { ordersDefinition: "placed", timezone: "Europe/Tirane", days: [day("2026-12-11", { placedOrders: 5, ordersAwaitingReconciliation: 1, ordersNotPlaced: 2 }), day("2026-12-12")] };
  const mixed = await loadBusinessReport("b", 1);
  expect(mixed.ordersDefinition).toBe("recorded");
  expect(mixed.days.map(d => d.orders)).toEqual([8, 8]);
});
