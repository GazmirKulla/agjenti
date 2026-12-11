import { beforeEach, describe, expect, it, vi } from "vitest";

const BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333", USER = "11111111-1111-4111-8111-111111111111";
const m = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  member: true, sameOrigin: true, surfaces: true,
  runReader: vi.fn(), events: [] as unknown[],
}));
vi.mock("@/lib/auth/request", () => ({ getRequestUser: async () => m.user, permittedWrite: () => m.sameOrigin, bearerToken: () => undefined }));
vi.mock("@/lib/tenant/access", () => ({ requireBusinessAccess: async (_u: string, slug: string) =>
  m.member && slug === "zana" ? { business: { id: "22222222-2222-4222-8222-222222222222", catalog_source: "internal" } } : null }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadDashboardProfile: async () => ({ enabledModules: ["orders", "inbox"] }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ surfacesEnabled: async () => m.surfaces }));
vi.mock("@/lib/business-assistant/readers", async original => ({
  ...await original<typeof import("@/lib/business-assistant/readers")>(),
  runReader: m.runReader, trackQuietly: (events: unknown[]) => { m.events.push(...events); },
}));

import { POST } from "./route";
import { signQuery, verifyQuery } from "@/lib/business-assistant/interaction-descriptor";
import { applyQueryChange } from "@/lib/business-assistant/interaction-change";
import { latestOnly } from "@/components/business-assistant/interaction-adapter";

const ARGS = { metric: "orders.count", period: "last_n_days", days: 14, group_by: "day", compare: "previous_period" };
const post = (body: unknown, slug = "zana") => POST(new Request(`https://agjenti.app/api/business-assistant/interaction?slug=${slug}`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const signed = (business = BUSINESS, dataset = "an_daily", args: Record<string, unknown> = ARGS) => signQuery(business, dataset, args)!;

beforeEach(() => {
  process.env.ASSISTANT_INTERACTIONS = "on"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.user = { id: USER }; m.member = true; m.sameOrigin = true; m.surfaces = true; m.events = [];
  m.runReader.mockReset();
  m.runReader.mockImplementation(async (_access, _kind, _args, turn: { datasets: Record<string, unknown> }) => {
    turn.datasets.an_new = { shape: "scalar", provenance: { reader: "assistant.reader.analytics", businessId: BUSINESS, generatedAt: "2026-12-11T13:30:00Z", partial: false }, label: "Porosi", unit: "count", value: 9 };
    return { kind: "analytics", status: "read", complete: true, asOf: "x", note: "" };
  });
});

describe("signed query descriptors", () => {
  it("verify only for the business, dataset and exact arguments they were signed for, and only while interactions are on", () => {
    const q = signed();
    expect(verifyQuery(BUSINESS, "an_daily", q)).toBe(true);
    expect(verifyQuery(OTHER, "an_daily", q)).toBe(false);
    expect(verifyQuery(BUSINESS, "an_other", q)).toBe(false);
    expect(verifyQuery(BUSINESS, "an_daily", { ...q, args: { ...q.args, metric: "orders.value" } })).toBe(false);
    delete process.env.ASSISTANT_INTERACTIONS;
    expect(signQuery(BUSINESS, "an_daily", ARGS)).toBeNull();
    expect(verifyQuery(BUSINESS, "an_daily", q)).toBe(false);
  });
});

describe("applying a change", () => {
  it("changes only what the control asks, clears what the old period needed, and limits only grouped queries", () => {
    expect(applyQueryChange({ metric: "orders.count", period: "last_n_days", days: 14 }, { period: "this_week" })).toEqual({ metric: "orders.count", period: "this_week" });
    expect(applyQueryChange({ metric: "orders.count", period: "this_month", compare: "previous_period" }, { compare: "none" })).toEqual({ metric: "orders.count", period: "this_month" });
    expect(applyQueryChange({ metric: "orders.count", period: "this_month" }, { limit: 5 })).toEqual({ metric: "orders.count", period: "this_month" });
    expect(applyQueryChange({ metric: "items.units", period: "this_month", group_by: "product" }, { limit: 5 })).toMatchObject({ limit: 5 });
  });
});

describe("the interaction route", () => {
  it("reads the server's own query with the change, for the session's business, through the analytics reader", async () => {
    const response = await post({ dataset: "an_daily", query: signed(), change: { period: "this_week" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "read", datasets: [{ shape: "scalar", value: 9 }] });
    const [access, kind, args] = m.runReader.mock.calls[0];
    expect(kind).toBe("analytics");
    expect(args).toEqual({ metric: "orders.count", period: "this_week", group_by: "day", compare: "previous_period" });
    expect(access).toMatchObject({ userId: USER, businessId: BUSINESS, modules: ["orders", "inbox"] });
    expect(m.events).toContainEqual(expect.objectContaining({ capability: "assistant.interaction", point: "read" }));
  });

  it("refuses a query signed for another business, an edited one, or one moved to another dataset", async () => {
    for (const query of [signed(OTHER), { ...signed(), args: { ...signed().args, metric: "orders.value" } }]) {
      const response = await post({ dataset: "an_daily", query, change: { period: "this_week" } });
      expect(response.status).toBe(403);
    }
    expect((await post({ dataset: "an_other", query: signed(), change: {} })).status).toBe(403);
    expect(m.runReader).not.toHaveBeenCalled();
  });

  it("refuses without a session, without membership (removed access), from another site, or with interactions or surfaces off", async () => {
    m.user = null;
    expect((await post({ dataset: "an_daily", query: signed(), change: {} })).status).toBe(401);
    m.user = { id: USER }; m.member = false;
    expect((await post({ dataset: "an_daily", query: signed(), change: {} })).status).toBe(403);
    m.member = true;
    expect((await post({ dataset: "an_daily", query: signed(), change: {} }, "other-business")).status).toBe(403);
    m.sameOrigin = false;
    expect((await post({ dataset: "an_daily", query: signed(), change: {} })).status).toBe(403);
    m.sameOrigin = true; m.surfaces = false;
    expect((await post({ dataset: "an_daily", query: signed(), change: {} })).status).toBe(404);
    m.surfaces = true;
    const q = signed();
    delete process.env.ASSISTANT_INTERACTIONS;
    expect((await post({ dataset: "an_daily", query: q, change: {} })).status).toBe(404);
    expect(m.runReader).not.toHaveBeenCalled();
  });

  it("refuses changes outside the catalog and extra fields, and arguments the analytics contract does not accept", async () => {
    for (const change of [{ period: "range" }, { compare: "forever" }, { limit: 999 }, { period: "this_week", business_id: OTHER }, { sql: "drop table orders" }])
      expect((await post({ dataset: "an_daily", query: signed(), change })).status).toBe(400);
    expect((await post({ dataset: "an_daily", query: signed(), change: {}, business_id: OTHER })).status).toBe(400);
    // A signed query whose arguments the contract refuses (a grouping its metric lacks) is not read.
    const bad = signed(BUSINESS, "an_bad", { metric: "customers.ordering", period: "this_month", group_by: "customer" });
    expect((await post({ dataset: "an_bad", query: bad, change: {} })).status).toBe(400);
    expect(m.runReader).not.toHaveBeenCalled();
  });

  it("passes a reader refusal through as a status, never as data (a module turned off, a switch off)", async () => {
    m.runReader.mockResolvedValueOnce({ kind: "analytics", status: "module_off", complete: false, reason: "orders", asOf: "x", note: "" });
    const response = await post({ dataset: "an_daily", query: signed(), change: { period: "last_week" } });
    expect(await response.json()).toMatchObject({ status: "module_off", datasets: [] });
  });
});

describe("stale answers", () => {
  it("lets only the newest request's answer through", () => {
    const gate = latestOnly();
    const first = gate.start(), second = gate.start();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    gate.cancel();
    expect(second()).toBe(false);
  });
});
