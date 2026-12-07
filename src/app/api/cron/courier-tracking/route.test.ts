import { afterEach, beforeEach, expect, it, vi } from "vitest";
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/couriers/shipments", () => ({ refreshOpenShipments: run }));
import { GET } from "./route";

const call = (auth?: string) => GET(new Request("https://app.test/api/cron/courier-tracking", { headers: auth ? { authorization: auth } : {} }));
beforeEach(() => { vi.stubEnv("CRON_SECRET", "cron-secret"); run.mockReset(); });
afterEach(() => vi.unstubAllEnvs());

it("runs only for the scheduler's secret", async () => {
  expect((await call()).status).toBe(401);
  expect((await call("Bearer wrong")).status).toBe(401);
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValue({ open: 3, refreshed: 2, failed: 1, skipped: 0 });
  const res = await call("Bearer cron-secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, refreshed: 2, failed: 1 });
});

it("reports a failed run so it is visible, without leaking details", async () => {
  run.mockRejectedValue(new Error("shipments_unavailable"));
  const res = await call("Bearer cron-secret");
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false });
});
