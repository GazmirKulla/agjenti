import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ agent: null as Record<string, unknown> | null, role: "owner", admin: false, save: vi.fn(), behavior: { voice: true, escalation: "handoff", missingKnowledge: "wait", orders: true } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const result = table === "ai_agents" ? { data: m.agent ? [m.agent] : [], error: null } : table === "business_users" ? { data: { role: m.role }, error: null } : { data: [], error: null };
  const query: Record<string, unknown> = {};
  Object.assign(query, { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: async () => result,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve) });
  return query;
} }) }));
vi.mock("@/lib/tenant/access", () => ({ isPlatformAdmin: async () => m.admin }));
vi.mock("@/lib/agents/behavior", () => ({ loadAgentBehavior: async () => m.behavior }));
vi.mock("@/lib/agent-configuration/service", () => ({ ConfigurationError: class extends Error {}, saveConfiguration: m.save }));
vi.mock("./communication-configuration", () => ({ prepareCommunicationConfiguration: vi.fn(), saveCommunicationConfiguration: vi.fn() }));
import { applyInstructionSplit, cleanSplit, type CurrentSettings } from "./instruction-facts";
import { withoutQuote } from "./instruction-text";

const original = "Përgjigju shkurt. Çmimi i puzzle 32×22 është 1.800 Lek.";
const settings: CurrentSettings = { missingKnowledge: "wait", escalation: "handoff", language: "customer", tone: "warm", length: "concise", emoji: "light" };
// Test data in the shape of Filiz Store's instructions (2 December).
const filiz = "Je asistenti i biznesit Filiz Store.\n\nPërgjigju me ton miqësor. Nëse informacioni mungon, kërko ndihmën e stafit.\n\nKlienti porosit në website dhe paguan me kartë.";
const staff = "Nëse informacioni mungon, kërko ndihmën e stafit.";
const tone = "Përgjigju me ton miqësor.";

beforeEach(() => { m.save.mockReset(); m.save.mockResolvedValue({ message: "U ruajt." }); m.role = "owner"; m.admin = false;
  m.agent = { id: "agent", instructions: filiz, communication: null, is_active: true, updated_at: "t1" }; });

it("moves a fact only with the span that states it, and puts the pointer to Njohuritë in its place", () => {
  expect(cleanSplit({ pointer: "Për çmimet përdor Njohuritë.", facts: [
    { title: "Çmimet", body: "Puzzle 32×22: 1.800 Lek", quote: "Çmimi i puzzle 32×22 është 1.800 Lek." },
    { title: "Dërgesa", body: "Falas", quote: "Dërgesa është falas." }, { title: "x", body: "", quote: "Përgjigju shkurt." }, "bad",
  ], notes: ["Mesazhi i parë përmban çmimet.", 3] }, original)).toEqual({ instructions: "Përgjigju shkurt. Për çmimet përdor Njohuritë.",
    facts: [{ title: "Çmimet", body: "Puzzle 32×22: 1.800 Lek" }], notes: ["Mesazhi i parë përmban çmimet."], repeats: [], conflicts: [] });
});

it("proposes nothing without findings or without remaining instructions", () => {
  expect(cleanSplit({ facts: [], repeats: [] }, original)).toMatchObject({ instructions: original, facts: [], repeats: [], conflicts: [] });
  expect(cleanSplit({ repeats: [{ quote: original, reason: "gjithçka" }] }, original)).toMatchObject({ instructions: original, repeats: [] });
  expect(cleanSplit(null, original).facts).toEqual([]);
});

it("removes only the quoted repeats; nothing else in the text changes", () => {
  const split = cleanSplit({ facts: [], repeats: [
    { quote: tone, reason: "Toni caktohet te Mënyra e komunikimit." },
    { quote: "Përgjigju gjithmonë me ton miqësor.", reason: "nuk është në tekst" },
  ] }, filiz, settings);
  expect(split.repeats.map((repeat) => repeat.quote)).toEqual([tone]);
  expect(split.instructions).toBe("Je asistenti i biznesit Filiz Store.\n\nNëse informacioni mungon, kërko ndihmën e stafit.\n\nKlienti porosit në website dhe paguan me kartë.");
});

it("keeps a conflict only about a known setting, for another of its values, quoted from the text", () => {
  const split = cleanSplit({ facts: [], conflicts: [
    { quote: staff, setting: "missingKnowledge", wants: "handoff", reason: "Udhëzimi kërkon stafin, cilësimi pret përgjigjen tënde." },
    { quote: staff, setting: "missingKnowledge", wants: "wait", reason: "e njëjta vlerë me cilësimin" },
    { quote: staff, setting: "orders", wants: "off", reason: "cilësim që nuk kontrollohet" },
    { quote: "Ia kalo stafit çdo pyetje.", setting: "escalation", wants: "notify", reason: "nuk është në tekst" },
  ] }, filiz, settings);
  expect(split.conflicts).toEqual([{ quote: staff, setting: "missingKnowledge", current: "wait", wants: "handoff", reason: "Udhëzimi kërkon stafin, cilësimi pret përgjigjen tënde." }]);
  // A conflict alone does not change the text: the owner decides.
  expect(split.instructions).toBe(filiz);
});

it("never removes a statement the owner must decide on, even when the other reading calls it a repeat or a fact", () => {
  const split = cleanSplit({ facts: [{ title: "Stafi", body: "x", quote: staff }],
    repeats: [{ quote: "Përgjigju me ton miqësor. Nëse informacioni mungon", reason: "mbivendoset" }, { quote: tone, reason: "Toni caktohet më poshtë." }],
    conflicts: [{ quote: staff, setting: "missingKnowledge", wants: "handoff", reason: "Kërkon stafin." }] }, filiz, settings);
  expect(split.facts).toEqual([]);
  expect(split.repeats.map((repeat) => repeat.quote)).toEqual([tone]);
  expect(split.instructions).toContain(staff);
});

it("removes a statement with the blank space it leaves", () => {
  expect(withoutQuote(filiz, staff)).toBe("Je asistenti i biznesit Filiz Store.\n\nPërgjigju me ton miqësor.\n\nKlienti porosit në website dhe paguan me kartë.");
  expect(withoutQuote("A\n\nB këtu.\n\nC", "B këtu.")).toBe("A\n\nC");
  expect(withoutQuote("A\r\n\r\nB këtu.\r\n\r\nC", "B këtu.")).toBe("A\n\nC");
  // A label left without its content goes with it.
  expect(withoutQuote("A\n\nPreferencat për stafin: Në çdo rast kur nuk di.\n\nC", "Në çdo rast kur nuk di.")).toBe("A\n\nC");
  expect(withoutQuote("A\n\nTjetër: X. Y.\n\nC", "Y.")).toBe("A\n\nTjetër: X.\n\nC");
  expect(withoutQuote("## Stili\n- Një.\n- Dy.\n- Tre.", "Dy.")).toBe("## Stili\n- Një.\n- Tre.");
});

const conflict = { quote: staff, setting: "missingKnowledge", current: "wait", wants: "handoff" };

it("keeping the setting removes the statement; following the instructions changes the setting, as one version", async () => {
  await applyInstructionSplit("business", "user", { agentId: "agent", updatedAt: "t1", instructions: filiz, facts: [], conflicts: [{ ...conflict, choice: "setting" }] });
  expect(m.save).toHaveBeenCalledWith("business", "user", [{ type: "agent.update", id: "agent", instructions: withoutQuote(filiz, staff), expected: "t1" }], "owner");
  m.save.mockClear();
  await applyInstructionSplit("business", "user", { agentId: "agent", updatedAt: "t1", instructions: filiz, facts: [], conflicts: [{ ...conflict, choice: "instructions" }] });
  expect(m.save).toHaveBeenCalledWith("business", "user", [{ type: "behavior.set", missingKnowledge: "handoff" }], "owner");
  m.save.mockClear();
  await applyInstructionSplit("business", "user", { agentId: "agent", updatedAt: "t1", instructions: filiz, facts: [],
    conflicts: [{ quote: tone, setting: "tone", current: "warm", wants: "formal", choice: "instructions" }] });
  expect(m.save.mock.calls[0][2]).toEqual([expect.objectContaining({ type: "agent.update", communication: expect.objectContaining({ tone: "formal", language: "customer" }) })]);
});

it("refuses a choice made on settings or instructions that changed since the check, and a behaviour change by a non-owner", async () => {
  const apply = (input: Record<string, unknown>) => applyInstructionSplit("business", "user", { agentId: "agent", updatedAt: "t1", instructions: filiz, facts: [], ...input });
  await expect(apply({ conflicts: [{ ...conflict, current: "acknowledge", choice: "setting" }] })).rejects.toThrow(/Cilësimet ndryshuan/);
  await expect(apply({ conflicts: [{ ...conflict, quote: "Ia kalo stafit çdo pyetje.", choice: "setting" }] })).rejects.toThrow(/Udhëzimet ndryshuan/);
  await expect(apply({ updatedAt: "t0", conflicts: [{ ...conflict, choice: "setting" }] })).rejects.toThrow(/Udhëzimet ndryshuan/);
  await expect(apply({ conflicts: [{ ...conflict, wants: "always", choice: "instructions" }] })).rejects.toThrow(/nuk është e vlefshme/);
  await expect(apply({ conflicts: [] })).rejects.toThrow(/të paktën një ndryshim/);
  m.role = "member";
  await expect(apply({ conflicts: [{ ...conflict, choice: "instructions" }] })).rejects.toThrow(/Vetëm pronari/);
  expect(m.save).not.toHaveBeenCalled();
});
