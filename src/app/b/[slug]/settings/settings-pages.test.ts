// Characterization of the settings pages' reads (P2-5): written against the pages while they still
// queried the service client themselves, and kept passing after the queries moved to `src/lib` loaders.
// Each query must keep its business (and user) filter.
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Result = { data: unknown; error: unknown };
const m = vi.hoisted(() => ({
  queries: [] as string[],
  results: {} as Record<string, unknown>,
  user: vi.fn(), access: vi.fn(),
  usage: vi.fn(), navigation: vi.fn(), allowed: vi.fn(), items: vi.fn(), setup: vi.fn(),
}));
vi.mock("@/lib/supabase/service", () => {
  const answer = (key: string, query: string): Promise<Result> => {
    const value = m.results[key];
    return Promise.resolve((typeof value === "function" ? value(query) : value) ?? { data: null, error: null });
  };
  const chain = (table: string) => {
    let query = `from(${table})`;
    m.queries.push(query);
    const index = m.queries.length - 1;
    const builder: unknown = new Proxy({}, {
      get: (_target, key) => key === "then"
        ? (resolve: (v: Result) => unknown, reject: (e: unknown) => unknown) => answer(table, query).then(resolve, reject)
        : (...args: unknown[]) => { query += `.${String(key)}(${args.map(a => JSON.stringify(a)).join(",")})`; m.queries[index] = query; return builder; },
    });
    return builder;
  };
  return { createServiceSupabase: () => ({
    from: chain,
    rpc: (name: string, args: unknown) => { const query = `rpc(${name},${JSON.stringify(args)})`; m.queries.push(query); return answer(`rpc:${name}`, query); },
  }) };
});
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: m.user, requireBusinessAccess: m.access }));
vi.mock("@/lib/billing/service", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/billing/service")>(),
  loadBillingUsage: m.usage, loadUsageBreakdown: async () => [], loadUsageKinds: async () => null,
}));
vi.mock("@/lib/billing/payments", () => ({ isPaidPlan: () => false, loadPaymentHistory: async () => [], syncPlanPayment: async () => null }));
vi.mock("@/lib/billing/pok", () => ({ pokConfigured: () => false, pokEnvironment: () => "test" }));
vi.mock("@/lib/dashboard/profile/service", () => ({ loadNavigationProfile: m.navigation }));
vi.mock("@/lib/dashboard/modules/entitlements", () => ({ loadAllowedModules: m.allowed }));
vi.mock("@/lib/items/business", () => ({ loadItemSetup: m.items }));
vi.mock("@/lib/setup/status", () => ({ loadSetupStatus: m.setup }));
vi.mock("@/lib/setup/model", () => ({ setupGateMessage: () => "Plotëso konfigurimin." }));
vi.mock("@/lib/agents/auto-reply", () => ({ setBusinessAutoReply: vi.fn() }));
vi.mock("@/lib/actions/manage", () => ({ saveBusinessActionSettings: vi.fn(), changeInvitation: vi.fn() }));
vi.mock("@/lib/crypto/tokens", () => ({ decryptSecret: (value: string) => `plain-${value}` }));
const ui = vi.hoisted(() => ({
  stub: async (name: string) => {
    const { createElement } = await import("react");
    return ({ children, ...props }: { children?: ReactNode }) => createElement("i", { "data-c": name, "data-p": JSON.stringify(props) }, children);
  },
}));
vi.mock("@/components/dashboard/action-form", async () => ({ ActionForm: await ui.stub("ActionForm") }));
vi.mock("@/components/dashboard/provision-business-form", async () => ({ ProvisionBusinessForm: await ui.stub("ProvisionBusinessForm") }));
vi.mock("@/components/dashboard/icon", async () => ({ Icon: await ui.stub("Icon") }));
vi.mock("@/components/settings/business-logo", async () => ({ BusinessLogoSettings: await ui.stub("BusinessLogoSettings") }));
vi.mock("@/components/dashboard/modules-settings", async () => ({ ModulesSettingsPanel: await ui.stub("ModulesSettingsPanel") }));
vi.mock("@/components/dashboard/operation-button", async () => ({ OperationButton: await ui.stub("OperationButton") }));
vi.mock("@/components/dashboard/language", async () => ({ DashboardLanguageSwitch: await ui.stub("DashboardLanguageSwitch") }));
vi.mock("@/components/dashboard/theme-switch", async () => ({ ThemeSwitch: await ui.stub("ThemeSwitch") }));
vi.mock("@/components/dashboard/pok-pay-button", async () => ({ PokPayButton: await ui.stub("PokPayButton") }));
import ActionsPage from "./actions/page";
import BillingPage from "./billing/page";
import BusinessPage from "./business/page";
import ModulesPage from "./modules/page";
import PreferencesPage from "./preferences/page";
import { actionCatalog } from "@/lib/actions/catalog";

const params = Promise.resolve({ slug: "demo" });
const business = { id: "biz-1", slug: "demo", name: "Demo", auto_reply: false };
const html = async (page: Promise<ReactNode>) => renderToStaticMarkup(await page as React.ReactElement);
const unescape = (text: string) => text.replaceAll("&quot;", "\"");

beforeEach(() => {
  vi.clearAllMocks();
  m.queries = []; m.results = {};
  m.user.mockResolvedValue({ id: "user-1" });
  m.access.mockResolvedValue({ admin: false, business });
  m.navigation.mockResolvedValue({ hiddenModules: [] });
  m.allowed.mockResolvedValue(["products"]);
  m.items.mockResolvedValue({ names: { plural: "Produktet" } });
  m.setup.mockResolvedValue({});
  m.usage.mockResolvedValue({ scope: "account", billingUserId: "payer-1", plan: "free", limit: 1000, used: 10, reserved: 0, extra: 0, extraReserved: 0, available: 990,
    periodStart: "2026-12-01T00:00:00Z", periodEnd: "2027-01-01T00:00:00Z", paidUntil: null });
});

it("actions: reads settings, the member's role and each action's permission for this business and user", async () => {
  m.results["rpc:can_execute_business_action"] = { data: true, error: null };
  m.results.business_action_settings = { data: [{ action_key: "business.provision", automation_allowed: true, invitation_days: 9 }], error: null };
  m.results.business_users = { data: { role: "owner" }, error: null };
  m.results.business_invitations = { data: [{ id: "inv-1", email: "client@example.test", details: { name: "Klient" }, status: "pending", expires_at: "2999-01-01T00:00:00Z", token_ciphertext: "secret" }], error: null };
  const page = await html(ActionsPage({ params }));
  expect(m.queries).toContain('from(business_action_settings).select("*").eq("business_id","biz-1")');
  expect(m.queries).toContain('from(business_users).select("role").eq("business_id","biz-1").eq("user_id","user-1").maybeSingle()');
  for (const key of Object.keys(actionCatalog))
    expect(m.queries).toContain(`rpc(can_execute_business_action,${JSON.stringify({ p_business: "biz-1", p_user: "user-1", p_action: key, p_automated: false })})`);
  expect(m.queries).toContain('from(business_invitations).select("id,email,details,status,expires_at,token_ciphertext").eq("source_business_id","biz-1").order("created_at",{"ascending":false}).limit(50)');
  expect(page).toContain("I disponueshëm për ty");
  expect(page).toContain("Ruaj konfigurimin");
  expect(page).toContain("client@example.test · Në pritje");
  expect(page).toContain("/join?request=plain-secret");
});

it("actions: sends owners without the partner capability to Modulet and shows a load failure", async () => {
  m.results["rpc:can_execute_business_action"] = { data: false, error: null };
  await expect(ActionsPage({ params })).rejects.toThrow("redirect:/b/demo/settings/modules");
  expect(m.queries.some(q => q.startsWith("from(business_invitations)"))).toBe(false);
  m.results["rpc:can_execute_business_action"] = (query: string) => ({ data: null, error: query.includes("business.provision") ? { message: "x" } : null });
  expect(await html(ActionsPage({ params }))).toContain("Nuk u ngarkuan veprimet.");
});

it("actions: an administrator without the capability sees the permission link and no invitations", async () => {
  m.access.mockResolvedValue({ admin: true, business });
  m.results["rpc:can_execute_business_action"] = { data: false, error: null };
  const page = await html(ActionsPage({ params }));
  expect(page).toContain("/admin/businesses/biz-1/permissions");
  expect(page).not.toContain("Ftesat e fundit");
});

it("actions: says when the invitations could not be read", async () => {
  m.results["rpc:can_execute_business_action"] = { data: true, error: null };
  m.results.business_invitations = { data: null, error: { message: "x" } };
  expect(await html(ActionsPage({ params }))).toContain("Ftesat nuk u ngarkuan.");
});

it("billing: names the payer by email only for someone who does not pay", async () => {
  m.results.profiles = { data: { email: "payer@example.test" }, error: null };
  const page = await html(BillingPage({ params, searchParams: Promise.resolve({}) }));
  expect(m.queries).toEqual(['from(profiles).select("email").eq("id","payer-1").maybeSingle()']);
  expect(page).toContain("Paketën e menaxhon payer@example.test, që e paguan.");
  m.queries = [];
  m.results.profiles = () => Promise.reject(new Error("down"));
  expect(await html(BillingPage({ params, searchParams: Promise.resolve({}) }))).toContain("Paketën e menaxhon pronari që e paguan.");
  m.queries = [];
  m.user.mockResolvedValue({ id: "payer-1" });
  await html(BillingPage({ params, searchParams: Promise.resolve({}) }));
  expect(m.queries).toEqual([]);
});

it("business: reads the catalog link, the logo and the connected Instagram account of this business", async () => {
  m.results.integrations = { data: { catalog_url: " https://shop.example.test/api " }, error: null };
  m.results.businesses = { data: { logo_url: "https://cdn.example.test/logo.png", logo_source: "instagram", logo_checked_at: null }, error: null };
  m.results.instagram_connections = { data: { id: "ig-1" }, error: null };
  const page = unescape(await html(BusinessPage({ params })));
  expect(m.queries).toContain('from(integrations).select("catalog_url").eq("business_id","biz-1").eq("kind","http").maybeSingle()');
  expect(m.queries).toContain('from(businesses).select("logo_url,logo_source,logo_checked_at").eq("id","biz-1").maybeSingle()');
  expect(m.queries).toContain('from(instagram_connections).select("id").eq("business_id","biz-1").eq("status","connected").maybeSingle()');
  expect(page).toContain("Lidhur me API të jashtme");
  expect(page).toContain('"logoUrl":"https://cdn.example.test/logo.png","source":"instagram","instagramConnected":true,"available":true');
  expect(page).toContain("Plotëso konfigurimin.");
});

it("business: shows panel products without a link and fails when the integration cannot be read", async () => {
  const page = unescape(await html(BusinessPage({ params })));
  expect(page).toContain("Produkte të krijuara në panel");
  expect(page).toContain('"logoUrl":null,"source":null,"instagramConnected":false,"available":false');
  m.results.integrations = { data: null, error: { message: "x" } };
  await expect(BusinessPage({ params })).rejects.toThrow("Nuk u ngarkua integrimi i biznesit.");
});

it("modules: offers provisioning only when this user may provision for this business", async () => {
  m.results["rpc:can_execute_business_action"] = { data: true, error: null };
  expect(unescape(await html(ModulesPage({ params })))).toContain('"provisioning":true');
  expect(m.queries).toEqual([`rpc(can_execute_business_action,${JSON.stringify({ p_business: "biz-1", p_user: "user-1", p_action: "business.provision", p_automated: false })})`]);
  m.results["rpc:can_execute_business_action"] = { data: null, error: { message: "x" } };
  expect(unescape(await html(ModulesPage({ params })))).toContain('"provisioning":false');
});

it("preferences: reads this user's attention preference in this business", async () => {
  m.results.business_users = { data: [{ user_id: "user-1" }, { user_id: "user-2" }], error: null };
  m.results.business_attention_preferences = { data: [{ user_id: "user-1" }, { user_id: "former-member" }], error: null };
  const page = unescape(await html(PreferencesPage({ params })));
  expect(m.queries).toEqual([
    'from(business_users).select("user_id").eq("business_id","biz-1")',
    'from(business_attention_preferences).select("user_id").eq("business_id","biz-1").eq("enabled",true)',
  ]);
  expect(page).toMatch(/Gjendja<\/span><span[^>]*>Aktive</);
  expect(page).toContain('"input":{"enabled":false}');
  m.results.business_attention_preferences = { data: [{ user_id: "user-2" }], error: null };
  const off = unescape(await html(PreferencesPage({ params })));
  expect(off).toMatch(/Gjendja<\/span><span[^>]*>Joaktive</);
  expect(off).toContain('"input":{"enabled":true}');
  m.results.business_attention_preferences = { data: null, error: { message: "x" } };
  await expect(PreferencesPage({ params })).rejects.toThrow("Preferenca e ndjekjes nuk u ngarkua.");
});

// A platform admin opens any business but is not a member: the switch is each member's own, so a refused switch is
// replaced by how many members follow the check (only current members count).
it("preferences: a platform admin who is not a member sees the members' state instead of a switch", async () => {
  m.access.mockResolvedValue({ admin: true, business });
  m.results.business_users = { data: [{ user_id: "owner-1" }, { user_id: "owner-2" }], error: null };
  m.results.business_attention_preferences = { data: [{ user_id: "owner-1" }, { user_id: "owner-2" }, { user_id: "user-1" }], error: null };
  const page = unescape(await html(PreferencesPage({ params })));
  expect(page).toContain("Aktive për 2 nga 2 anëtarë");
  expect(page).toContain("E sheh këtë biznes si administrator.");
  expect(page).not.toContain("attention.configure");
});
