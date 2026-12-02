import { expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ used: [{ used: 169 }] as { used: number }[], replies: 109, campaigns: 0, failing: false }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  let campaign: "none" | "only" | null = null;
  const query: Record<string, unknown> = {};
  Object.assign(query, {
    select: () => query, in: () => query, eq: () => query,
    is: () => { campaign = "none"; return query; }, not: () => { campaign = "only"; return query; },
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(m.failing ? { error: { message: "x" } }
      : table === "business_usage" ? { data: m.used, error: null } : { count: campaign === "only" ? m.campaigns : m.replies, error: null }).then(resolve),
  });
  return query;
} }) }));
import { loadUsageKinds } from "./service";

it("splits the period's replies into customers, campaigns and the Assistant (the rest of the count)", async () => {
  expect(await loadUsageKinds(["b"], "2026-11-19")).toEqual({ customers: 109, campaigns: 0, assistant: 60 });
  m.campaigns = 9;
  expect(await loadUsageKinds(["b"], "2026-11-19")).toEqual({ customers: 109, campaigns: 9, assistant: 51 });
  // A count that reads lower than the sent replies never shows a negative Assistant share.
  m.used = [{ used: 100 }];
  expect((await loadUsageKinds(["b"], "2026-11-19"))?.assistant).toBe(0);
  expect(await loadUsageKinds([], "2026-11-19")).toEqual({ customers: 0, campaigns: 0, assistant: 0 });
  m.failing = true;
  expect(await loadUsageKinds(["b"], "2026-11-19")).toBeNull();
});
