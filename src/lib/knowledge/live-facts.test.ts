import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], refresh: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const q = { select: () => q, eq: () => q, in: () => q, then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: m.rows, error: null }).then(ok) };
  return q;
} }) }));
vi.mock("./live-source", () => ({ refreshLiveSources: m.refresh }));
import { liveFactsFor, LiveSlotError, numberOf, renderLiveSlots, type LiveFact } from "./live-facts";

const source = { url: "https://www.bankofalbania.org/r", purpose: "Kursi zyrtar EUR", maxAgeMinutes: 60, publisher: "Banka e Shqipërisë" };
const fact = (over: Partial<LiveFact> = {}): LiveFact => ({ id: "f1", knowledgeId: "k1", purpose: "Kursi EUR", publisher: "BSH", status: "current", value: "89.76", sourceDate: "27.11.2026", readAt: "x", ...over });
beforeEach(() => { vi.clearAllMocks(); m.rows = []; });

it("reads a number the way pages write it", () => {
  expect(numberOf("89.76")).toBe(89.76);
  expect(numberOf("89,76")).toBe(89.76);
  expect(numberOf("1.234,56")).toBe(1234.56);
  expect(numberOf("1,234.56")).toBe(1234.56);
  expect(numberOf("+10°C")).toBe(10);
  expect(numberOf("e hënë")).toBeNull();
});

it("fills values and arithmetic from verified facts only, with the page's decimal mark", () => {
  expect(renderLiveSlots("20 EUR janë [[calc:20*f1]] lekë (kursi [[fact:f1]]).", [fact()])).toEqual({ text: "20 EUR janë 1795.2 lekë (kursi 89.76).", used: ["f1"] });
  expect(renderLiveSlots("[[calc: 20 * f1 ]]", [fact({ value: "89,76" })]).text).toBe("1795,2");
  expect(renderLiveSlots("[[calc:(100+50)/f1]]", [fact({ value: "2" })]).text).toBe("75");
  expect(renderLiveSlots("Pa vlera.", [fact()])).toEqual({ text: "Pa vlera.", used: [] });
});

it("refuses a slot it cannot fill from a usable fact", () => {
  for (const [text, facts] of [["[[fact:f2]]", [fact()]], ["[[calc:20*30]]", [fact()]], ["[[calc:20*f1]]", [fact({ status: "unavailable", value: null })]],
    ["[[calc:f1/0]]", [fact()]], ["[[calc:20*f1; drop]]", [fact()]], ["[[calc:20*f1]]", [fact({ value: "e hënë" })]], ["[[calc:20*f1", [fact()]]] as const)
    expect(() => renderLiveSlots(text, [...facts]), text).toThrow(LiveSlotError);
});

it("gives a current value, a stale one with its date, and none when it is too old or for another address", async () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const entries = [{ id: "k1", live_source: source }, { id: "k2", live_source: source }, { id: "k3", live_source: source }, { id: "k4", live_source: { ...source, url: "https://new.example/r" } }, { id: "k5", live_source: null }];
  m.rows = [
    { knowledge_entry_id: "k1", url: source.url, value: "89.76", source_date: "27.11.2026", read_at: "2026-12-01T11:30:00Z" },
    { knowledge_entry_id: "k2", url: source.url, value: "89.70", source_date: "26.11.2026", read_at: "2026-12-01T10:30:00Z" },
    { knowledge_entry_id: "k3", url: source.url, value: "89.60", source_date: "25.11.2026", read_at: "2026-12-01T09:00:00Z" },
    { knowledge_entry_id: "k4", url: source.url, value: "89.50", source_date: null, read_at: "2026-12-01T11:59:00Z" },
  ];
  const facts = await liveFactsFor("b", entries, { refresh: false, deadline: now + 30000, now });
  expect(facts.map(f => [f.id, f.knowledgeId, f.status, f.value])).toEqual([
    ["f1", "k1", "current", "89.76"], ["f2", "k2", "stale", "89.70"], ["f3", "k3", "unavailable", null], ["f4", "k4", "unavailable", null]]);
  expect(m.refresh).not.toHaveBeenCalled();
});

it("reads an outdated source again before the reply, live only", async () => {
  m.rows = [{ knowledge_entry_id: "k1", url: source.url, value: "89.76", source_date: null, read_at: new Date(Date.now() - 3 * 3600_000).toISOString() }];
  m.refresh.mockResolvedValue({ read: 1, failed: 0 });
  await liveFactsFor("b", [{ id: "k1", live_source: source }], { refresh: true, deadline: Date.now() + 38000 });
  expect(m.refresh).toHaveBeenCalledWith(1, "k1");
});
