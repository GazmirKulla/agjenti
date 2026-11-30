import { beforeEach, describe, expect, it, vi } from "vitest";

// The business's knowledge as the check reads it: the rows being edited and whether any other entry is active.
const m = vi.hoisted(() => ({ rows: [] as { id: string; title: string; body: string }[], others: 1, events: [] as string[], readFails: false }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const q: Record<string, unknown> = {};
  for (const name of ["select", "eq", "not"]) q[name] = () => q;
  q.in = async () => ({ data: m.rows, error: m.readFails ? { message: "x" } : null });
  q.limit = async () => ({ data: Array.from({ length: m.others }, (_, i) => ({ id: `o${i}` })), error: null });
  return q;
} }) }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: async (_: string, point: string) => { m.events.push(point); } }));
vi.mock("./proposal-compare", () => ({ compareWithActiveKnowledge: vi.fn() }));
import { checkKnowledgeWrites, WRITE_CHECK_LIMIT, writeCheckNotice } from "./write-check";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const match = (differs: boolean) => ({ id: id(9), title: "Dërgesa", body: "Transporti kushton 200 lekë.", updatedAt: "t", evidence: "200 lekë", differs, difference: differs ? "200 kundrejt 300 lekë" : "" });
beforeEach(() => { m.rows = []; m.others = 1; m.events = []; m.readFails = false; });

describe("the check before a knowledge change is confirmed", () => {
  it("shows where a new text disagrees with an active entry, as a line of the same review", async () => {
    const compare = vi.fn(async () => ({ current: [match(true)], question: "" }));
    const check = await checkKnowledgeWrites("b", [{ type: "knowledge.save", id: id(1), title: "Transporti", body: "Transporti kushton 300 lekë.", is_active: true }], compare);
    expect(check.status).toBe("conflict");
    expect(check.lines).toEqual([{ label: "Kontrolli · “Transporti”", before: "“Dërgesa”: Transporti kushton 200 lekë.", after: "Thotë ndryshe: 200 kundrejt 300 lekë" }]);
    expect(writeCheckNotice(check)).toContain("thonë ndryshe");
    expect(m.events).toEqual(["conflict"]);
  });

  it("leaves out the entries the same change touches, and marks the same topic as a possible duplicate", async () => {
    const compare = vi.fn(async () => ({ current: [match(false)], question: "" }));
    const check = await checkKnowledgeWrites("b", [
      { type: "knowledge.save", id: id(1), title: "Dërgesa e re", body: "Dërgojmë brenda ditës.", is_active: true },
      { type: "knowledge.active", id: id(2), is_active: false },
    ], compare);
    expect(compare).toHaveBeenCalledWith("b", expect.objectContaining({ title: "Dërgesa e re" }), [id(1), id(2)]);
    expect(check.status).toBe("overlap");
    expect(check.lines[0].after).toContain("dyfishim");
  });

  it("does not compare a text that did not change, one switched off, or a change without knowledge", async () => {
    const compare = vi.fn();
    m.rows = [{ id: id(1), title: "Orari", body: "9–18" }];
    expect((await checkKnowledgeWrites("b", [{ type: "knowledge.save", id: id(1), title: "Orari", body: "9–18", expected: "t", is_active: true }], compare)).status).toBe("none");
    expect((await checkKnowledgeWrites("b", [{ type: "knowledge.save", id: id(3), title: "X", body: "Y", is_active: false }], compare)).status).toBe("none");
    expect((await checkKnowledgeWrites("b", [{ type: "behavior.set", voice: true }], compare)).status).toBe("none");
    expect(compare).not.toHaveBeenCalled();
    expect(m.events).toEqual([]);
  });

  it("calls no model when there is no other active knowledge", async () => {
    m.others = 0;
    const compare = vi.fn();
    expect((await checkKnowledgeWrites("b", [{ type: "knowledge.save", id: id(1), title: "A", body: "B", is_active: true }], compare)).status).toBe("clean");
    expect(compare).not.toHaveBeenCalled();
  });

  it("never blocks: when the comparison fails the owner is told it did not run", async () => {
    const check = await checkKnowledgeWrites("b", [{ type: "knowledge.save", id: id(1), title: "A", body: "B", is_active: true }], vi.fn(async () => { throw new Error("down"); }));
    expect(check).toMatchObject({ status: "unavailable", lines: [] });
    expect(writeCheckNotice(check)).toContain("nuk u krye");
    expect(m.events).toEqual(["unavailable"]);
  });

  it("compares at most a few texts in one change and says the rest wait for the daily review", async () => {
    const compare = vi.fn(async () => ({ current: [], question: "" }));
    const saves = Array.from({ length: WRITE_CHECK_LIMIT + 2 }, (_, i) => ({ type: "knowledge.save", id: id(i + 1), title: `T${i}`, body: `B${i}`, is_active: true }));
    const check = await checkKnowledgeWrites("b", saves, compare);
    expect(compare).toHaveBeenCalledTimes(WRITE_CHECK_LIMIT);
    expect(check).toMatchObject({ status: "clean", checked: WRITE_CHECK_LIMIT, skipped: 2 });
    expect(writeCheckNotice(check)).toContain("rishikimi i përditshëm");
  });
});
