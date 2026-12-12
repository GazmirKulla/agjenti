import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Workstream D: the view the owner changed reaches the next message only as a query this server signed for this
 * business and dataset, changed through the fixed choices and checked by the analytics contract; the planner gets the
 * checked arguments, never a value or the signature, and a view that fails is left out.
 */
const m = vi.hoisted(() => ({ surfaces: vi.fn(), events: [] as unknown[] }));
vi.mock("./report-surface", () => ({ surfacesOn: m.surfaces }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: vi.fn(async (e: unknown[]) => { m.events.push(...e); }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => { throw new Error("no database in this test"); } }));

import { signQuery } from "./interaction-descriptor";
import { activeViewContext, checkInteractionView } from "./interaction-view";
import { parseUIContext } from "./context";

const BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const args = { metric: "orders.count", period: "this_month", group_by: "day" };
beforeEach(() => {
  vi.stubEnv("ASSISTANT_INTERACTIONS", "on"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-secret-key-for-signatures");
  m.surfaces.mockReset(); m.surfaces.mockResolvedValue(true); m.events = [];
});
afterEach(() => { vi.unstubAllEnvs(); });
const view = (over: Record<string, unknown> = {}) => ({ dataset: "an_1234abcd", query: signQuery(BUSINESS, "an_1234abcd", args)!, change: { period: "last_n_days", days: 7 }, ...over });

it("a signed view, changed through the fixed choices, gives the planner only the checked arguments", async () => {
  expect(await checkInteractionView(BUSINESS, view())).toEqual({ ok: true, args: { metric: "orders.count", period: "last_n_days", days: 7, group_by: "day" } });
  const context = await activeViewContext(BUSINESS, view({ change: { compare: "previous_period" } }));
  expect(context).toMatchObject({ reader: "analytics", args: { metric: "orders.count", period: "this_month", compare: "previous_period" } });
  // No signature, no dataset id, no value reaches the planner.
  expect(JSON.stringify(context)).not.toMatch(/signature|an_1234abcd|[a-f0-9]{64}/);
  expect(m.events).toEqual([expect.objectContaining({ capability: "assistant.interaction", point: "view" })]);
});

it("refuses a view signed for another business or dataset, an edited query, interactions or surfaces off, and a contract refusal", async () => {
  expect(await checkInteractionView(OTHER, view())).toMatchObject({ ok: false, point: "denied" });
  expect(await checkInteractionView(BUSINESS, view({ dataset: "an_other" }))).toMatchObject({ ok: false, point: "denied" });
  const edited = view(); edited.query = { ...edited.query, args: { ...edited.query.args, metric: "orders.value" } };
  expect(await checkInteractionView(BUSINESS, edited)).toMatchObject({ ok: false, point: "denied" });
  m.surfaces.mockResolvedValueOnce(false);
  expect(await checkInteractionView(BUSINESS, view())).toMatchObject({ ok: false, point: "off", reason: "assistant_surfaces" });
  // Arguments the analytics contract refuses (a grouping the metric lacks) stay refused, as the interaction route refuses them.
  const total = { dataset: "an_total", query: signQuery(BUSINESS, "an_total", { metric: "messages.inbound", period: "this_month", group_by: "product" })!, change: { period: "last_month" } };
  expect(await checkInteractionView(BUSINESS, total)).toMatchObject({ ok: false, point: "invalid", reason: expect.stringContaining("contract:") });
  vi.stubEnv("ASSISTANT_INTERACTIONS", "off");
  expect(await checkInteractionView(BUSINESS, view())).toMatchObject({ ok: false, point: "off" });
  expect(await activeViewContext(BUSINESS, view())).toBeNull();
  expect(m.events.at(-1)).toMatchObject({ point: "off", reason: "view:interactions" });
});

it("a view of the wrong shape is dropped from the page context, never an error; a valid one is kept for the server to verify", () => {
  const base = { page: "home", entryPoint: "home" };
  expect(parseUIContext({ ...base, activeView: { dataset: "an_1", query: { reader: "analytics", args: {}, signature: "x" }, change: {} } })).toEqual(base);
  expect(parseUIContext({ ...base, activeView: { ...view(), change: { period: "range", from: "2026-01-01" } } })).toEqual(base);
  expect(parseUIContext({ ...base, activeView: view() })?.activeView).toEqual(view());
});
