import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Interaction continuity, client to planner: the view the owner changed (and the server read) goes with the next
 * message of the same conversation; the server verifies it and the planner gets only checked arguments.
 */
const m = vi.hoisted(() => ({ surfaces: vi.fn() }));
vi.mock("@/lib/business-assistant/report-surface", () => ({ surfacesOn: m.surfaces }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => { throw new Error("no database in this test"); } }));

import { signQuery } from "@/lib/business-assistant/interaction-descriptor";
import { activeViewContext } from "@/lib/business-assistant/interaction-view";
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
  const tampered = { ...parsed.activeView!, query: { ...parsed.activeView!.query, args: { ...parsed.activeView!.query.args, metric: "orders.value" } } };
  expect(await activeViewContext(BUSINESS, tampered)).toBeNull();
  expect(await activeViewContext(BUSINESS, read("an_aaaa1111", { limit: 5 }, OTHER) as never)).toBeNull();
  m.surfaces.mockResolvedValueOnce(false);
  expect(await activeViewContext(BUSINESS, parsed.activeView!)).toBeNull();
});
