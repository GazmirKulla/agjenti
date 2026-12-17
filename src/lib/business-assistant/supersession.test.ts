import { describe, expect, it } from "vitest";
import { collectDatasets, describeOffer, EARLIER_READING } from "./reader-datasets";
import type { Dataset } from "@/lib/presentation/protocol";

const B = "22222222-2222-4222-8222-222222222222";
const ORDER = "33333333-3333-4333-8333-333333333333";
const at = (h: number) => `2026-12-17T${String(h).padStart(2, "0")}:00:00Z`;
/** What a reader returns with its own datasets (the shape collectDatasets takes), one record, one scalar. */
const read = (value: number, o: { partial?: boolean; generated?: number } = {}) => ({ status: "read", complete: !o.partial, facts: [
  { class: "verified", standing: o.partial ? "incomplete" : "current", at: at(9), cite: { type: "order", id: ORDER, label: "Porosia #123", href: `/b/zana/orders?order=${ORDER}` } }],
  datasets: { order123_total: { shape: "scalar", provenance: { reader: "assistant.reader.order_detail", businessId: B, generatedAt: at(o.generated ?? 10), timezone: "Europe/Tirane", partial: !!o.partial },
    label: "Totali", unit: "money", currency: "ALL", value } as Dataset } });
const newTurn = () => ({ timezone: "Europe/Tirane", parts: {}, entities: {}, versions: {} as Record<string, string>, superseded: [] as string[] });
function readAll(values: (number | [number, { partial?: boolean; generated?: number }])[]) {
  const offer: Record<string, Dataset> = {}, turn = newTurn(), superseded: string[][] = [];
  for (const v of values) {
    const [value, o] = Array.isArray(v) ? v : [v, {}];
    collectDatasets("order_detail", read(value, o) as never, B, offer, undefined, turn);
    superseded.push(turn.superseded.splice(0));
  }
  const described = Object.fromEntries(describeOffer(offer, new Set(), {}, turn.versions).map(d => [d.id, d as { label: string; reading?: number; supersededBy?: string; partial?: true }]));
  return { offer, turn, superseded, described };
}

describe("S2 supersession: logical identity, reading version, current vs earlier", () => {
  it("one entity, two readings: the key stays the entity's, the version is a suffix; the earlier is labelled and points at the latest", () => {
    const { offer, described, superseded } = readAll([4500, 5200]);
    expect(Object.keys(offer)).toEqual(["order123_total", "order123_total_r2"]);
    expect(described.order123_total).toMatchObject({ supersededBy: "order123_total_r2" });
    expect(described.order123_total.label.startsWith(`${EARLIER_READING} (`)).toBe(true);
    expect(described.order123_total_r2).toMatchObject({ reading: 2, label: "Totali" });
    expect(described.order123_total_r2.supersededBy).toBeUndefined();
    expect(superseded[1]).toEqual([`order:${ORDER}`]);
    // The earlier reading stays in the offer, bindable for a comparison, with its own value.
    expect((offer.order123_total as { value: number }).value).toBe(4500);
  });

  it("a chain across several re-reads: every earlier reading points at the latest; readings are counted in order", () => {
    const { described } = readAll([1, 2, 3]);
    expect(described.order123_total.supersededBy).toBe("order123_total_r3");
    expect(described.order123_total_r2.supersededBy).toBe("order123_total_r3");
    expect(described.order123_total_r3).toMatchObject({ reading: 3 });
    expect(described.order123_total_r3.supersededBy).toBeUndefined();
    expect(described.order123_total_r2.label.startsWith(EARLIER_READING)).toBe(true);
  });

  it("a record that changes back (A, B, A): the third reading is a new latest, never dropped as the first one again", () => {
    const { offer, described } = readAll([4500, 5200, 4500]);
    expect(Object.keys(offer)).toEqual(["order123_total", "order123_total_r2", "order123_total_r3"]);
    expect((offer.order123_total_r3 as { value: number }).value).toBe(4500);
    expect(described.order123_total_r2.supersededBy).toBe("order123_total_r3");
  });

  it("identical content with newer freshness: no new version, no label, nothing superseded", () => {
    const { offer, described, superseded } = readAll([[4500, { generated: 10 }], [4500, { generated: 11 }]]);
    expect(Object.keys(offer)).toEqual(["order123_total"]);
    expect(described.order123_total.label).toBe("Totali");
    expect(superseded.flat()).toEqual([]);
  });

  it("partial then complete, complete then partial: a new reading either way; the latest is not assumed more complete", () => {
    const up = readAll([[4500, { partial: true }], 4500]);
    expect(up.described.order123_total).toMatchObject({ supersededBy: "order123_total_r2", partial: true });
    expect(up.described.order123_total_r2.partial).toBeUndefined();
    const down = readAll([4500, [4500, { partial: true }]]);
    expect(down.described.order123_total_r2).toMatchObject({ reading: 2, partial: true });
    expect(down.described.order123_total.partial).toBeUndefined();
    expect(down.described.order123_total.supersededBy).toBe("order123_total_r2");
  });

  it("a changed value and a changed standing (incomplete → current) are both new readings", () => {
    expect(Object.keys(readAll([4500, 4600]).offer)).toHaveLength(2);
    expect(Object.keys(readAll([[4500, { partial: true }], [4500, {}]]).offer)).toHaveLength(2);
  });
});
