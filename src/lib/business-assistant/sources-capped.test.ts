import { describe, expect, it } from "vitest";
import { partsWithSources, valuesRead } from "./citations";
import { parseBlocks, type MetricsBlock } from "./blocks";

const parts = (n: number, note?: string): MetricsBlock => ({ type: "metrics", version: 1, title: "Vlerat sipas monedhës",
  items: Array.from({ length: n }, (_, i) => ({ label: `Shitjet · C${i}`, value: null, note: `${i + 1}00 C${i}` })), ...(note ? { note } : {}) });
const sources = (n: number, note?: string): MetricsBlock => ({ type: "metrics", version: 1, title: "Burimet",
  items: Array.from({ length: n }, (_, i) => ({ label: `${i + 1}. Porosia #${100 + i}`, value: null, note: "Rekord i verifikuar", href: `/b/zana/orders/${i + 1}` })), ...(note ? { note } : {}) });

/**
 * The invariant: every Source number the reply text can cite ([1]…[N], the Sources' own numbering) is either an item
 * of the block or named in its note. Named is not kept (no link, no class): the test only says none points at nothing.
 */
function everySourceAccountedFor(block: MetricsBlock, n: number) {
  const shown = new Set(block.items.flatMap(i => /^(\d+)\. /.exec(i.label)?.[1] ?? []).map(Number));
  const note = block.note ?? "";
  const ranges = [...note.matchAll(/burimet? (\d+)(?:–(\d+))?/gi)].flatMap(m => { const a = +m[1], b = m[2] ? +m[2] : a; return Array.from({ length: b - a + 1 }, (_, k) => a + k); });
  const labelled = [...note.matchAll(/(\d+)\. Porosia/g)].map(m => +m[1]);
  for (let k = 1; k <= n; k++) expect(shown.has(k) || ranges.includes(k) || labelled.includes(k), `Source ${k}`).toBe(true);
}

describe("Sources in the 4-block reply: capped only when they cannot fit whole, every omission named (never kept by naming)", () => {
  it("fits whole: exactly as before (every value, every Source, no omission note)", () => {
    const m = partsWithSources(parts(2), sources(6))!;
    expect(m.items).toHaveLength(8);
    expect(m.note).toBeUndefined();
  });
  it("too many: every value stays, the Sources fill the room, the ones left out keep their labels in the note", () => {
    const m = partsWithSources(parts(3), sources(8))!;
    expect(m.items.slice(0, 3).map(i => i.label)).toEqual(["Shitjet · C0", "Shitjet · C1", "Shitjet · C2"]);
    expect(m.items.slice(3).map(i => i.label)).toEqual(["1. Porosia #100", "2. Porosia #101", "3. Porosia #102", "4. Porosia #103", "5. Porosia #104"]);
    expect(m.note).toBe("Pa vend si burime më vete: 6. Porosia #105; 7. Porosia #106; 8. Porosia #107.");
    everySourceAccountedFor(m, 8);
    expect(parseBlocks([m])).toEqual([m]);
  });
  it("currency values in all eight items: no Source as an item, all of them named, every value kept", () => {
    const m = partsWithSources(parts(8), sources(3))!;
    expect(m.items.map(i => i.label)).toEqual(parts(8).items.map(i => i.label));
    expect(m.note).toBe("Pa vend si burime më vete: 1. Porosia #100; 2. Porosia #101; 3. Porosia #102.");
    everySourceAccountedFor(m, 3);
    expect(parseBlocks([m])).toEqual([m]);
  });
  it("many Sources with long labels: labels while the note holds them, the rest by number", () => {
    const long: MetricsBlock = { ...sources(8), items: sources(8).items.map((i, k) => ({ ...i, label: `${k + 1}. ${"Njohuri e gjatë për dërgesën ".repeat(4)}`.slice(0, 120) })) };
    const m = partsWithSources(parts(6, "Të dhëna të paplota."), long)!;
    expect(m.note!.length).toBeLessThanOrEqual(400);
    expect(m.note).toMatch(/^Të dhëna të paplota\. Pa vend si burime më vete: 3\. /);
    expect(m.note).toMatch(/Edhe burimet \d+–8\.$/);
    const shown = m.items.filter(i => /^\d+\. /.test(i.label)).length;
    expect(shown).toBe(2);
    const labelled = (m.note!.match(/\d+\. Njohuri/g) ?? []).length;
    const [, from] = /Edhe burimet (\d+)–8/.exec(m.note!)!;
    expect(2 + labelled + 1).toBe(+from);
  });
  it("one left out: named with its label", () => {
    expect(partsWithSources(parts(2), sources(7))!.note).toBe("Pa vend si burim më vete: 7. Porosia #106.");
  });
  it("notes too long together, all items fit: the values' note stays, the Sources' own note yields", () => {
    const m = partsWithSources(parts(4, "Të dhëna të paplota."), sources(4, "x".repeat(390)))!;
    expect(m.items).toHaveLength(8);
    expect(m.note).toBe("Të dhëna të paplota.");
  });
  it("partial recovery: the values read keep their incomplete marks and note, and every Source is accounted for", () => {
    const base = parts(3);
    const read = valuesRead(null, {}, []) ?? { ...base, title: "Vlerat e lexuara", note: "Të lexuara para se përgjigjja të ndërpritej: të dhëna, jo përgjigje e plotë." };
    const m = partsWithSources({ ...read, items: base.items.map((i, k) => k === 1 ? { ...i, note: `${i.note} · Nga të dhëna të paplota` } : i) }, sources(7))!;
    expect(m.note).toMatch(/^Të lexuara para se përgjigjja të ndërpritej/);
    expect(m.items[1].note).toContain("Nga të dhëna të paplota");
    everySourceAccountedFor(m, 7);
  });
});
