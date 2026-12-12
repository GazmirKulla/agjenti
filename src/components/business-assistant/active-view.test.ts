import type { InteractionView } from "@/lib/business-assistant/interaction-change";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Interaction continuity, client to planner: the view the owner changed (and the server read) goes with the next
 * message of the same conversation; the server verifies it and the planner gets only checked arguments.
 */
const m = vi.hoisted(() => ({ surfaces: vi.fn() }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ surfacesOn: m.surfaces }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => { throw new Error("no database in this test"); } }));

import { signDescriptor, signQuery } from "@/lib/business-assistant/interaction-descriptor";
import { describeCalculation } from "@/lib/business-assistant/calculation-reader";
import { activeViewContext, viewNotice } from "@/lib/business-assistant/interaction-view";
import { parseUIContext, type AssistantUIContext } from "@/lib/business-assistant/context";
import { nextActiveView, withActiveView, type ActiveView, type ViewEvent } from "./active-view";

const BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const page: AssistantUIContext = { page: "home", entryPoint: "home" };
const A = "zana:conv-a", B = "zana:conv-b";
beforeEach(() => { vi.stubEnv("ASSISTANT_INTERACTIONS", "on"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-secret-key-for-signatures"); m.surfaces.mockReset(); m.surfaces.mockResolvedValue(true); });
afterEach(() => vi.unstubAllEnvs());
const read = (dataset: string, change: Record<string, unknown>, business = BUSINESS) =>
  ({ dataset, query: signQuery(business, dataset, { metric: "orders.count", period: "this_month", group_by: "day" })!, change });
const run = (events: ViewEvent[], start: ActiveView | null = null) => events.reduce(nextActiveView, start);

it("only an applied view is active; the latest applied wins across cards; a reset clears only its own card", () => {
  const week = read("an_aaaa1111", { period: "last_n_days", days: 7 }), compare = read("an_bbbb2222", { compare: "previous_period" });
  // Nothing applied (a read still loading or failed reports nothing): nothing goes with the message.
  expect(withActiveView(page, run([]), A)).toEqual(page);
  const both = run([{ type: "applied", scope: A, owner: "c1", view: week }, { type: "applied", scope: A, owner: "c2", view: compare }]);
  expect(withActiveView(page, both, A).activeView).toEqual(compare);
  // Resetting the older card leaves the newer one; resetting the active one clears it (the older does not come back).
  expect(run([{ type: "cleared", owner: "c1" }], both)?.view).toEqual(compare);
  expect(run([{ type: "cleared", owner: "c2" }], both)).toBeNull();
  // The same card changed again: its newest applied view.
  const again = read("an_aaaa1111", { period: "last_month" });
  expect(run([{ type: "applied", scope: A, owner: "c1", view: again }], both)?.view).toEqual(again);
});

it("another conversation or business never carries the view over", () => {
  const active = run([{ type: "applied", scope: A, owner: "c1", view: read("an_aaaa1111", { limit: 5 }) }]);
  expect(withActiveView(page, active, B)).toEqual(page);
  expect(run([{ type: "scope", scope: B }], active)).toBeNull();
  expect(run([{ type: "scope", scope: A }], active)).toBe(active);
  expect(withActiveView(page, active, "agjenti:conv-a")).toEqual(page);
});

it("end to end: the request body's view is parsed, verified and reaches the planner as arguments only", async () => {
  const active = run([{ type: "applied", scope: A, owner: "c1", view: read("an_aaaa1111", { period: "last_n_days", days: 7 }) }]);
  const body = JSON.parse(JSON.stringify({ context: withActiveView(page, active, A) }));
  const parsed = parseUIContext(body.context)!;
  const planner = await activeViewContext(BUSINESS, parsed.activeView!);
  expect(planner).toMatchObject({ reader: "analytics", args: { metric: "orders.count", period: "last_n_days", days: 7, group_by: "day" } });
  expect(JSON.stringify(planner)).not.toMatch(/signature|an_aaaa1111|[a-f0-9]{64}/);
  // A tampered change, another business's signature or an expired switch: no view reaches the planner.
  const view = parsed.activeView as InteractionView;
  const tampered = { ...view, query: { ...view.query, args: { ...view.query.args, metric: "orders.value" } } };
  expect(await activeViewContext(BUSINESS, tampered)).toBeNull();
  expect(await activeViewContext(BUSINESS, read("an_aaaa1111", { limit: 5 }, OTHER) as never)).toBeNull();
  m.surfaces.mockResolvedValueOnce(false);
  expect(await activeViewContext(BUSINESS, parsed.activeView!)).toBeNull();
});

const PRODUCT = "44444444-4444-4444-8444-444444444444";
const discount = (business = BUSINESS) => signDescriptor("calculation", business, describeCalculation("discount", "ALL",
  { price: { value: 2400, source: "verified", ref: { type: "product", id: PRODUCT } }, percent: { value: 15, source: "hypothetical" } },
  { operation: "product.edit", field: "price_amount", output: "discounted_price", target: PRODUCT }))!;

it("Phase 4b continuity: the calculator showed 15%, the owner moved it to 25%; the next message carries 25% and the server recomputes it", async () => {
  const changed = { dataset: "calc_abcd1234", calculation: discount() as unknown as Record<string, unknown>, inputs: { percent: 25 } };
  const active = run([{ type: "applied", scope: A, owner: "calc", view: changed }]);
  const body = JSON.parse(JSON.stringify({ context: withActiveView(page, active, A) }));
  const parsed = parseUIContext(body.context)!;
  const planner = await activeViewContext(BUSINESS, parsed.activeView!);
  expect(planner).toMatchObject({ reader: "calculation", calculator: "discount", currency: "ALL",
    inputs: { price: { value: 2400, source: "verified" }, percent: { value: 25, source: "hypothetical" } }, outputs: { discount_amount: 600, discounted_price: 1800 } });
  // The planner sees values and the server's result, never the signature; a notice tells it nothing was changed.
  expect(JSON.stringify(planner)).not.toMatch(/signature|[a-f0-9]{64}/);
  expect(viewNotice(planner!).content).toContain("1800");
  // Another conversation does not carry it; a cleared calculator carries nothing.
  expect(withActiveView(page, active, B)).toEqual(page);
  expect(run([{ type: "cleared", owner: "calc" }], active)).toBeNull();
});

it("Phase 4b continuity is refused: a verified input changed by the client, another business's or an edited calculation, interactions or surfaces off", async () => {
  const view = (inputs: Record<string, number | null>, calculation: unknown = discount()) => ({ dataset: "calc_abcd1234", calculation: calculation as Record<string, unknown>, inputs });
  expect(await activeViewContext(BUSINESS, view({ price: 1 }))).toBeNull();
  expect(await activeViewContext(BUSINESS, view({ percent: 25 }, discount(OTHER)))).toBeNull();
  expect(await activeViewContext(BUSINESS, view({ percent: 25 }, { ...discount(), outputs: { discounted_price: 1 } }))).toBeNull();
  m.surfaces.mockResolvedValueOnce(false);
  expect(await activeViewContext(BUSINESS, view({ percent: 25 }))).toBeNull();
  vi.stubEnv("ASSISTANT_INTERACTIONS", "off");
  expect(await activeViewContext(BUSINESS, view({ percent: 25 }))).toBeNull();
  // An empty input is not invented: the result is missing, named by its input.
  vi.stubEnv("ASSISTANT_INTERACTIONS", "on");
  expect(await activeViewContext(BUSINESS, view({ percent: null }))).toMatchObject({ missing: "percent" });
  expect(await activeViewContext(BUSINESS, view({ percent: null }))).not.toHaveProperty("outputs");
});
