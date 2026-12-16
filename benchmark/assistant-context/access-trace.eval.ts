/**
 * Which module list reaches the Assistant (README.md "Filter key"). Every Assistant entry point builds access.modules
 * from loadDashboardProfile(...).enabledModules (route.ts, operation/, interaction/, conversations/ routes); this traces
 * that list through the production code with only the database client replaced: no database, no network, no model.
 *   - A section the owner hid (dashboard_profile.hiddenModules) stays in access.modules: loadDashboardProfile applies the
 *     package entitlement (allowed_business_modules), so the readers and operations keep it; only navigation drops it.
 *   - A module the package does not allow leaves access.modules, and its readers are module_off.
 *   - readBusinessSettings derives shown/hidden from that same entitled list, so its `hidden` is empty even when the
 *     owner hid sections (a pre-existing reporting gap, recorded in the research report; not changed here).
 */
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ profile: null as unknown, allowed: [] as string[] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  rpc: async (name: string) => name === "allowed_business_modules" ? { data: m.allowed, error: null } : { data: [], error: null },
  from: () => {
    let columns = "";
    const q: Record<string, unknown> = { select: (c: string) => { columns = c; return q; }, eq: () => q,
      maybeSingle: async () => ({ data: columns === "dashboard_profile" ? { dashboard_profile: m.profile }
        : { item_kind: "product", item_plural: null, item_singular: null, product_fields: [], stock_settings: null }, error: null }) };
    return q;
  },
}) }));
import { MODULE_IDS } from "@/lib/dashboard/modules/types";
import { loadDashboardProfile, loadNavigationProfile } from "@/lib/dashboard/profile/service";
import { rebuildProfileFromModules } from "@/lib/dashboard/profile/generate";
import { readerCatalog } from "@/lib/business-assistant/readers";
import { readBusinessSettings } from "@/lib/settings/store";

const shownWithoutOrders = () => {
  const shown = MODULE_IDS.filter(id => id !== "orders");
  return { ...rebuildProfileFromModules([...shown]), enabledModules: [...shown], hiddenModules: ["orders"] };
};
const fulfillment = (modules: string[]) => readerCatalog({ modules }).find(r => r.kind === "fulfillment")!;
beforeEach(() => { m.allowed = [...MODULE_IDS]; m.profile = shownWithoutOrders(); });

it("a hidden but entitled section stays in the Assistant's modules; only navigation drops it", async () => {
  const access = { modules: (await loadDashboardProfile("b")).enabledModules };
  expect(access.modules).toContain("orders");
  expect((await loadNavigationProfile("b")).navigationItems).not.toContain("orders");
  expect(fulfillment(access.modules)).not.toHaveProperty("off");
});

it("a module the package does not allow leaves the Assistant's modules, and its readers are module_off", async () => {
  m.allowed = MODULE_IDS.filter(id => id !== "orders");
  m.profile = rebuildProfileFromModules([...MODULE_IDS]);
  const access = { modules: (await loadDashboardProfile("b")).enabledModules };
  expect(access.modules).not.toContain("orders");
  expect(fulfillment(access.modules)).toMatchObject({ off: "module_off" });
});

it("the Assistant's settings view reports no hidden section even when the owner hid one (pre-existing gap)", async () => {
  const settings = await readBusinessSettings("b");
  expect(settings.modules.hidden).toEqual([]);
  expect(settings.modules.shown).toContain("orders");
});
