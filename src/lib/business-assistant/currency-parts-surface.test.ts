import { describe, expect, it } from "vitest";
import { currencyParts, currencyPartsInSurface } from "./citations";
import type { Dataset, Surface } from "@/lib/presentation/protocol";

/** P0-4: the currency parts inside the answer's surface, or null when they cannot go there whole (the caller keeps today's blocks). */
const BUSINESS = "22222222-2222-4222-8222-222222222222";
const p = { reader: "assistant.reader.analytics", businessId: BUSINESS, generatedAt: "2026-12-16T12:00:00Z", partial: false };
const money = (currency: string, value: number): Dataset => ({ shape: "scalar", provenance: p, label: `Vlera e porosive · ${currency}`, unit: "money", currency, value });
const datasets: Record<string, Dataset> = { an_eur: money("EUR", 363), an_all: money("ALL", 56950),
  an_count: { shape: "scalar", provenance: p, label: "Porosi", unit: "count", value: 57 } };
const readings = [{ ids: ["an_eur", "an_all"], label: "Vlera e porosive", complete: true, totals: [{ currency: "EUR", value: 363 }, { currency: "ALL", value: 56950 }] }];
const surface = (children = 1): Surface => ({ type: "surface", version: 2, root: "root", data: { an_count: datasets.an_count },
  components: [{ id: "root", type: "stack", direction: "vertical", children: Array.from({ length: children }, (_, i) => `m${i}`) },
    ...Array.from({ length: children }, (_, i) => ({ id: `m${i}`, type: "metric", data: "an_count", delta: false }))] } as Surface);

describe("currencyPartsInSurface", () => {
  it("adds every part as its own metric under one section with the block's title and note; the model's components are kept", () => {
    const made = currencyPartsInSurface({ readings, datasets }, surface(), BUSINESS)!;
    expect(made).not.toBeNull();
    expect(Object.keys(made.data).sort()).toEqual(["an_all", "an_count", "an_eur"]);
    const section = made.components.find(c => c.type === "section") as { heading: string; children: string[] };
    expect(section.heading).toBe(`${currencyParts({ readings }, new Set()).block!.title} · Monedhat mbahen veç dhe nuk mblidhen.`);
    expect(section.children).toHaveLength(2);
    expect(made.components.find(c => c.id === "m0")).toEqual(surface().components[1]);
    expect(currencyParts({ readings }, new Set(Object.keys(made.data))).block).toBeNull();
  });
  it("a root with no room for another child: the answer and the section become one stack", () => {
    const made = currencyPartsInSurface({ readings, datasets }, surface(12), BUSINESS)!;
    expect(made.root).not.toBe("root");
    expect(made.components.find(c => c.id === made.root)).toMatchObject({ type: "stack", children: ["root", expect.any(String)] });
  });
  it("a grid or a horizontal stack root is wrapped, never given a new cell or column (review #3)", () => {
    for (const root of [{ id: "root", type: "grid", columns: 2, children: ["m0"] }, { id: "root", type: "stack", direction: "horizontal", children: ["m0"] }]) {
      const base = { ...surface(), components: [root, surface().components[1]] } as Surface;
      const made = currencyPartsInSurface({ readings, datasets }, base, BUSINESS)!;
      expect(made, root.type).not.toBeNull();
      expect(made.components.find(c => c.id === "root")).toEqual(root);
      expect(made.components.find(c => c.id === made.root)).toMatchObject({ type: "stack", direction: "vertical", children: ["root", expect.any(String)] });
    }
  });
  it("null when a reading is not complete: its block keeps the note that says so (review #2)", () => {
    expect(currencyParts({ readings: [{ ...readings[0], complete: false }] }, new Set()).block!.note).toContain("Të dhëna të paplota");
    expect(currencyPartsInSurface({ readings: [{ ...readings[0], complete: false }], datasets }, surface(), BUSINESS)).toBeNull();
  });
  it("null (today's blocks kept) when a part is not in the offer, a reading has no datasets, nothing is missing, or another business", () => {
    expect(currencyPartsInSurface({ readings, datasets: { an_count: datasets.an_count, an_eur: datasets.an_eur } }, surface(), BUSINESS)).toBeNull();
    expect(currencyPartsInSurface({ readings: [{ ...readings[0], ids: [] }], datasets }, surface(), BUSINESS)).toBeNull();
    expect(currencyPartsInSurface({ readings: [], datasets }, surface(), BUSINESS)).toBeNull();
    expect(currencyPartsInSurface({ readings, datasets }, surface(), "99999999-9999-4999-8999-999999999999")).toBeNull();
  });
});
