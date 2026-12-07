import { expect, it, vi } from "vitest";
const read = vi.hoisted(() => ({ answer: vi.fn() }));
vi.mock("@/lib/integrations/zana", async (original) => ({
  ...(await original<typeof import("@/lib/integrations/zana")>()),
  readExternalOrder: read.answer,
}));
import { confirmExternalOrder, readExternalStatus, recordExternalOrderNumber, recordExternalStatus } from "./external-status";

const now = new Date("2026-11-17T10:00:00Z");

it("reads a website status with its name, keeping a past time and refusing unsafe keys", () => {
  expect(readExternalStatus({ status: "in_printing", statusLabel: " Në printim ", changedAt: "2026-11-17T09:00:00Z" }, now))
    .toEqual({ status: "in_printing", label: "Në printim", at: "2026-11-17T09:00:00.000Z" });
  expect(readExternalStatus({ status: "ready" }, now)).toEqual({ status: "ready", label: "ready", at: now.toISOString() });
  // A time far in the future would block later notices: the arrival time is kept instead.
  expect(readExternalStatus({ status: "ready", changedAt: "2030-01-01T00:00:00Z" }, now)?.at).toBe(now.toISOString());
  expect(readExternalStatus({ status: "drop table" }, now)).toBeNull();
  expect(readExternalStatus({ status: 5 }, now)).toBeNull();
});

it("writes only this business's order sent to the website, and never over a newer status", async () => {
  const calls: unknown[][] = [];
  const query = {
    update: (...args: unknown[]) => (calls.push(["update", ...args]), query),
    eq: (...args: unknown[]) => (calls.push(["eq", ...args]), query),
    or: (...args: unknown[]) => (calls.push(["or", ...args]), query),
    select: vi.fn(async () => ({ data: [{ id: "o1" }], error: null })),
  };
  const db = { from: () => query } as never;
  expect(await recordExternalStatus(db, "biz", "ord_1", { status: "ready", label: "E printuar", at: "2026-11-17T09:00:00.000Z" })).toBe(true);
  expect(calls).toContainEqual(["eq", "business_id", "biz"]);
  expect(calls).toContainEqual(["eq", "external_system", "external"]);
  expect(calls).toContainEqual(["eq", "external_order_id", "ord_1"]);
  expect(calls).toContainEqual(["or", "external_status_at.is.null,external_status_at.lte.2026-11-17T09:00:00.000Z"]);
  query.select.mockResolvedValueOnce({ data: [], error: null });
  expect(await recordExternalStatus(db, "biz", "ord_1", { status: "ready", label: "E printuar", at: "2026-11-17T08:00:00.000Z" })).toBe(false);
});

it("marks an order removed only when the website answers it has none, and clears the mark when it shows the order", async () => {
  const calls: unknown[][] = [];
  const query: Record<string, unknown> = {};
  for (const name of ["update", "eq", "is", "not"]) query[name] = (...args: unknown[]) => (calls.push([name, ...args]), query);
  query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve);
  const db = { from: () => query } as never;

  read.answer.mockResolvedValueOnce({ ok: false, gone: true });
  expect(await confirmExternalOrder(db, "biz", "ord_1", now)).toEqual({ ok: false, gone: true });
  expect(calls).toEqual([["update", { external_removed_at: now.toISOString() }], ["eq", "business_id", "biz"],
    ["eq", "external_system", "external"], ["eq", "external_order_id", "ord_1"], ["is", "external_removed_at", null]]);

  calls.length = 0;
  read.answer.mockResolvedValueOnce({ ok: true, view: { status: "pending", items: [] } });
  await confirmExternalOrder(db, "biz", "ord_1", now);
  expect(calls[0]).toEqual(["update", { external_removed_at: null }]);
  expect(calls).toContainEqual(["not", "external_removed_at", "is", null]);

  // No answer or an error: nothing is written.
  calls.length = 0;
  read.answer.mockResolvedValueOnce({ ok: false, gone: false });
  expect(await confirmExternalOrder(db, "biz", "ord_1", now)).toEqual({ ok: false, gone: false });
  expect(calls).toEqual([]);
});

it("keeps the website's own order number from a read, only for this business's order and only when it differs", async () => {
  const calls: unknown[][] = [];
  const query: Record<string, unknown> = {};
  for (const name of ["update", "eq", "is", "not", "or"]) query[name] = (...args: unknown[]) => (calls.push([name, ...args]), query);
  query.select = async () => ({ data: [{ id: "o1" }], error: null });
  query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve);
  const db = { from: () => query } as never;
  expect(await recordExternalOrderNumber(db, "biz", "ord_1", 558)).toBe(true);
  expect(calls).toEqual([["update", { external_order_number: 558 }], ["eq", "business_id", "biz"], ["eq", "external_system", "external"],
    ["eq", "external_order_id", "ord_1"], ["or", "external_order_number.is.null,external_order_number.neq.558"]]);

  calls.length = 0;
  read.answer.mockResolvedValueOnce({ ok: true, view: { orderNumber: 558, status: "in_progress", items: [] } });
  await confirmExternalOrder(db, "biz", "ord_1", now);
  expect(calls).toContainEqual(["update", { external_order_number: 558 }]);
});
