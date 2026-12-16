import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  user: vi.fn(),
  memberships: vi.fn(),
  access: vi.fn(),
  starter: vi.fn(),
  tables: {} as Record<string, unknown>,
  update: vi.fn(),
}));
vi.mock("./starter", () => ({ createStarterWorkspace: mocks.starter }));
vi.mock("@/lib/tenant/access", () => ({
  getSessionUser: mocks.user,
  listMemberships: mocks.memberships,
  requireBusinessAccess: mocks.access,
}));
vi.mock("@/lib/platform/settings", () => ({ getAppSettings: mocks.settings }));
// Every read resolves to the table's canned result; updates are recorded.
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "eq", "not", "order", "limit"]) chain[name] = () => chain;
      chain.maybeSingle = async () => mocks.tables[table];
      chain.then = (ok: (value: unknown) => void) => ok(mocks.tables[table]);
      chain.update = (row: unknown) => { mocks.update(table, row); const done = { eq: () => done, select: () => done, then: (ok: (v: unknown) => void) => ok({ error: null }) }; return done; };
      return chain;
    },
  }),
}));
import { createBusiness, finishOnboardingProfile } from "./actions";
import { allQuestionKeys, emptyAnswers } from "./model";
import { emptyDetails } from "./audio-fields";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.settings.mockResolvedValue({ onboarding_steps: [...allQuestionKeys] });
  mocks.user.mockResolvedValue({ id: "verified-user" });
  mocks.memberships.mockResolvedValue({ admin: false, businesses: [] });
  mocks.tables = {};
});

describe("onboarding step 1: the business and its sources", () => {
  it("creates the business for the verified owner and confirms the sources next", async () => {
    mocks.starter.mockResolvedValue({ ok: true, slug: "biznes-1", instagramUsername: "zana.store", website: null });
    const result = await createBusiness(form({ name: "Zana", instagramUsername: "@zana.store", website: "", user_id: "victim" }));
    expect(result).toEqual({ destination: "/onboarding/sources?slug=biznes-1&instagram=zana.store" });
    expect(mocks.starter).toHaveBeenCalledWith("verified-user", { name: "Zana", instagramUsername: "@zana.store", website: "" });
  });
  it("goes straight to the questions without sources", async () => {
    mocks.starter.mockResolvedValue({ ok: true, slug: "biznes-1", instagramUsername: null, website: null });
    expect(await createBusiness(form({ name: "Zana" }))).toEqual({ destination: "/onboarding/questions?slug=biznes-1" });
  });
  it("returns the validation error and creates nothing for anonymous people", async () => {
    mocks.starter.mockResolvedValue({ error: "Vendos emrin e biznesit (të paktën 2 karaktere).", status: 400 });
    expect(await createBusiness(form({ name: "Z" }))).toEqual({ error: "Vendos emrin e biznesit (të paktën 2 karaktere)." });
    mocks.user.mockResolvedValue(null);
    expect((await createBusiness(form({ name: "Zana" }))).error).toBeTruthy();
    expect(mocks.starter).toHaveBeenCalledTimes(1);
  });
  it("keeps platform administrators in the admin workspace", async () => {
    mocks.memberships.mockResolvedValue({ admin: true, businesses: [] });
    expect(await createBusiness(form({ name: "Zana" }))).toEqual({ destination: "/admin" });
    expect(mocks.starter).not.toHaveBeenCalled();
  });
});

describe("onboarding step 2: instructions from the answers", () => {
  const business = { id: "b1", slug: "biznes-1", name: "Zana" };
  const answers = { ...emptyAnswers, name: "Zana", businessType: "retail", useCases: ["orders"] };
  beforeEach(() => {
    mocks.access.mockResolvedValue({ business });
    mocks.tables = {
      business_onboarding: { data: { answers } },
      ai_agents: { data: { id: "a1", instructions: "" } },
      business_discovery_jobs: { data: [] },
    };
  });
  it("replaces the untouched starter instructions, also the text an earlier onboarding wrote", async () => {
    mocks.tables.business_onboarding = { data: { answers: { ...answers, details: { ...emptyDetails, handoffRules: "Ankesat i merr Ana." } } } };
    expect(await finishOnboardingProfile("biznes-1")).toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith("ai_agents", expect.objectContaining({ instructions: "Kur ia kalon bisedën stafit: Ankesat i merr Ana." }));
    mocks.update.mockClear();
    mocks.tables.ai_agents = { data: { id: "a1", instructions: "Je pjesë e ekipit të biznesit Zana dhe flet në emër të tij. Përgjigju në gjuhën e klientit me ton miqësor dhe profesional. Përdor vetëm katalogun dhe njohuritë e biznesit. Mos shpik çmime, stok ose politika. Kur mungon informacioni, kërko ndihmën e stafit." } };
    await finishOnboardingProfile("biznes-1");
    expect(mocks.update).toHaveBeenCalledWith("ai_agents", expect.objectContaining({ instructions: "Kur ia kalon bisedën stafit: Ankesat i merr Ana." }));
  });
  it("leaves instructions the owner changed, and waits for a scan proposal", async () => {
    mocks.tables.ai_agents = { data: { id: "a1", instructions: "Udhëzimet e mia" } };
    await finishOnboardingProfile("biznes-1");
    mocks.tables.ai_agents = { data: { id: "a1", instructions: "" } };
    mocks.tables.business_discovery_jobs = { data: [{ status: "running", checkpoint: {} }] };
    await finishOnboardingProfile("biznes-1");
    expect(mocks.update).not.toHaveBeenCalledWith("ai_agents", expect.anything());
  });
  it("gives a business without product fields the suggested fields of its category", async () => {
    mocks.tables.businesses = { data: { product_fields: [] } };
    expect(await finishOnboardingProfile("biznes-1")).toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith("businesses", expect.objectContaining({
      product_fields: expect.arrayContaining([expect.objectContaining({ key: "ngjyra", variant: true })]),
    }));
  });
  it("keeps the owner's own product fields, and finishes even when they cannot be read", async () => {
    mocks.tables.businesses = { data: { product_fields: [{ key: "druri", label: "Druri", type: "text" }] } };
    await finishOnboardingProfile("biznes-1");
    expect(mocks.update).not.toHaveBeenCalledWith("businesses", expect.anything());
    delete mocks.tables.businesses;
    expect(await finishOnboardingProfile("biznes-1")).toEqual({ ok: true });
  });
  it("does nothing for a business the person cannot open", async () => {
    mocks.access.mockResolvedValue(null);
    expect(await finishOnboardingProfile("tjeter")).toEqual({ ok: false });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
