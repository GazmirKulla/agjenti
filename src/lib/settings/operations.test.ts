import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ settings: null as unknown, stored: [] as unknown[] }));
vi.mock("./store", () => ({
  readBusinessSettings: async () => m.settings,
  storeOwnFields: async (_b: string, _u: string, raw: unknown) => { m.stored.push(["fields", raw]); return { fields: [] }; },
  storeQuestions: async (_b: string, _u: string, raw: unknown) => { m.stored.push(["questions", raw]); return { fields: [] }; },
  storeItemSetup: async () => ({ success: "U ruajt." }), storeModules: async (_b: string, _u: string, ids: unknown) => { m.stored.push(["modules", ids]); return { success: "ok" }; },
}));
vi.mock("@/lib/products/linked-sync", () => ({ syncLinkedProducts: async () => ({}), describeSync: () => ({ success: "ok" }) }));
vi.mock("@/lib/integrations/zana", () => ({ probeLinkedCatalog: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => { const q: Record<string, unknown> = {}; Object.assign(q, { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) }); return q; } }) }));
import { executeSettingsOperation, isSettingsOperation, prepareSettingsOperation } from "./operations";

const base = () => ({ item: { kind: "product", plural: null, singular: null },
  fields: [{ key: "ngjyra", label: "Ngjyra", type: "text" }], questions: [{ key: "teksti", label: "Teksti", type: "text", ask: true }],
  modules: { shown: ["orders"], hidden: ["campaigns"], available: ["orders", "campaigns"] } });
beforeEach(() => { m.settings = base(); m.stored = []; });

describe("the Assistant changes the business settings through the same writers as Cilësimet", () => {
  it("has no stock rules to change: they are fixed in code", () => {
    expect(isSettingsOperation("stock.settings")).toBe(false);
  });
  it("changes the product fields and keeps the questions, and the other way round", async () => {
    const fields = await prepareSettingsOperation("b", "structure.fields", { fields: [{ key: "ngjyra", label: "Ngjyra", type: "text" }, { label: "Masa", type: "select", variant: true, options: ["S", "M"] }] });
    expect(fields.lines[0].after).toBe("Ngjyra (tekst); Masa (zgjedh klienti: S, M)");
    const questions = await prepareSettingsOperation("b", "structure.questions", { questions: [{ label: "Dizajni", type: "photo" }] });
    expect(questions.lines[0]).toMatchObject({ before: "Teksti (tekst)", after: "Dizajni (foto)" });
  });
  it("refuses an unknown kind and a section the package does not allow", async () => {
    await expect(prepareSettingsOperation("b", "structure.kind", { kind: "spaceship" })).rejects.toThrow("Zgjidh");
    await expect(prepareSettingsOperation("b", "modules.configure", { show: ["payments"] })).rejects.toThrow("payments");
    const prepared = await prepareSettingsOperation("b", "modules.configure", { show: ["campaigns"], hide: ["orders"] });
    expect(prepared.shown).toEqual(["campaigns"]);
  });
  it("writes only when the settings are still what the owner reviewed", async () => {
    const input = { fields: [{ key: "ngjyra", label: "Ngjyra", type: "text" }, { label: "Masa", type: "text" }] };
    const prepared = await prepareSettingsOperation("b", "structure.fields", input);
    await executeSettingsOperation("b", "u", "structure.fields", input, prepared.snapshot);
    expect(m.stored).toEqual([["fields", input.fields]]);
    m.settings = { ...base(), fields: [] };
    await expect(executeSettingsOperation("b", "u", "structure.fields", input, prepared.snapshot)).rejects.toThrow("ndryshuan");
  });
  it("needs a connected website catalog for a refresh or a check", async () => {
    await expect(prepareSettingsOperation("b", "catalog.sync", {})).rejects.toThrow("Integrimet");
  });
});
