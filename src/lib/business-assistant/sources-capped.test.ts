import { describe, expect, it } from "vitest";
import { partsWithSources } from "./citations";
import { parseBlocks, type MetricsBlock } from "./blocks";

const parts = (n: number, note?: string): MetricsBlock => ({ type: "metrics", version: 1, title: "Vlerat sipas monedhës",
  items: Array.from({ length: n }, (_, i) => ({ label: `Shitjet · C${i}`, value: null, note: `${i + 1}00 C${i}` })), ...(note ? { note } : {}) });
const sources = (n: number, note?: string): MetricsBlock => ({ type: "metrics", version: 1, title: "Burimet",
  items: Array.from({ length: n }, (_, i) => ({ label: `${i + 1}. Porosia ${i + 1}`, value: null, href: `/b/zana/orders/${i + 1}` })), ...(note ? { note } : {}) });

describe("Sources in the 4-block reply: capped only when they cannot fit whole, and never silently", () => {
  it("fits whole: exactly as before (every value, every Source, no omission note)", () => {
    const m = partsWithSources(parts(2), sources(6))!;
    expect(m.items).toHaveLength(8);
    expect(m.note).toBeUndefined();
  });
  it("too many: every value stays, the Sources fill the room, the ones left out are named by number", () => {
    const m = partsWithSources(parts(3), sources(8), )!;
    expect(m.items.slice(0, 3).map(i => i.label)).toEqual(["Shitjet · C0", "Shitjet · C1", "Shitjet · C2"]);
    expect(m.items.slice(3).map(i => i.label)).toEqual(["1. Porosia 1", "2. Porosia 2", "3. Porosia 3", "4. Porosia 4", "5. Porosia 5"]);
    expect(m.note).toBe("Burimet 6–8 nuk shfaqen këtu: nuk ka vend.");
    expect(parseBlocks([m])).toEqual([m]);
  });
  it("one left out: named alone", () => {
    expect(partsWithSources(parts(2), sources(7))!.note).toBe("Burimi 7 nuk shfaqet këtu: nuk ka vend.");
  });
  it("notes too long together: the values' note and the omission stay, the Sources' own note yields", () => {
    const m = partsWithSources(parts(4, "Të dhëna të paplota."), sources(6, "x".repeat(390)))!;
    expect(m.note).toBe("Të dhëna të paplota. Burimet 5–6 nuk shfaqen këtu: nuk ka vend.");
  });
  it("no room for a single Source (8 values): null, the caller keeps the blocks as they were", () => {
    expect(partsWithSources(parts(8), sources(2))).toBeNull();
  });
});
