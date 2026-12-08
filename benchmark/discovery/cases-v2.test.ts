import { describe, expect, it } from "vitest";
import { discoveryCases } from "./cases";
import { discoveryCasesV2 } from "./cases-v2";
import { denominators } from "./score";

describe("discovery dataset v2", () => {
  it("leaves v1 as first evaluated and names every v2 case apart", () => {
    expect(discoveryCases).toHaveLength(13);
    expect(discoveryCases.every(c => c.dataset === undefined)).toBe(true);
    const ids = [...discoveryCases, ...discoveryCasesV2].map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(discoveryCasesV2.every(c => c.dataset === "v2")).toBe(true);
  });

  it("is well formed: enough customers to read, truths about customers who wrote, pairs that exist", () => {
    const all = new Set([...discoveryCases, ...discoveryCasesV2].map(c => c.id));
    for (const c of discoveryCasesV2) {
      expect(denominators(c).customers, c.id).toBeGreaterThanOrEqual(8);
      const wrote = new Set(c.messages.filter(m => m.from === "klienti").map(m => m.customer));
      for (const p of c.truth.planted) expect(p.supporters.every(s => wrote.has(s)), `${c.id}/${p.id}`).toBe(true);
      if (c.pair) expect(all.has(c.pair.with), `${c.id} pairs with ${c.pair.with}`).toBe(true);
      for (const p of c.truth.planted) for (const ref of p.records?.refs ?? []) expect(c.records?.some(r => r.ref === ref), `${c.id}: ${ref}`).toBe(true);
    }
  });

  it("covers each pair the refinement asks for, with cases that must stay quiet", () => {
    const quiet = discoveryCasesV2.filter(c => c.truth.expect === "none").map(c => c.id);
    expect(quiet).toEqual(expect.arrayContaining(["returns-answered-by-staff", "ordinary-questions-empty-records", "variant-available-blue-dress",
      "routine-demand-bag", "recurring-handled-hours"]));
    expect(discoveryCasesV2.filter(c => !c.records?.length).length).toBeGreaterThanOrEqual(2);
  });
});
