import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/presentation/protocol";
import type { Dataset } from "@/lib/presentation/protocol";
import { readingId } from "./reader-datasets";

const scalar = (value: number, generatedAt = "2026-12-17T10:00:00.000Z") =>
  ({ shape: "scalar", label: "Totali", unit: "count", value, provenance: { source: "workflow", generatedAt, partial: false } }) as unknown as Dataset;
const key48 = `workflow_${"a".repeat(39)}`;

describe("readingId (S2): a reading of a held key", () => {
  it("a 48-character key: an equal re-read adds nothing, a changed one gets a suffixed id within 48 characters", () => {
    expect(key48).toHaveLength(48);
    const offer: Record<string, Dataset> = { [key48]: scalar(1) };
    expect(readingId(key48, scalar(1, "2026-12-17T11:00:00.000Z"), offer)).toBeNull(); // generatedAt aside, the same reading
    const second = readingId(key48, scalar(2), offer)!;
    expect(second).toBe(`${key48.slice(0, 45)}_r2`);
    expect(second.length).toBeLessThanOrEqual(48);
    offer[second] = scalar(2);
    expect(readingId(key48, scalar(2), offer)).toBeNull();
    expect(readingId(key48, scalar(3), offer)).toBe(`${key48.slice(0, 45)}_r3`);
  });

  it("terminates (null) when every reading id up to the offer's limit is held with other content; never loops", () => {
    const offer: Record<string, Dataset> = { [key48]: scalar(0) };
    for (let n = 2; n <= LIMITS.datasets + 1; n++) offer[`${key48.slice(0, 48 - `_r${n}`.length)}_r${n}`] = scalar(n);
    expect(readingId(key48, scalar(-1), offer)).toBeNull();
  });

  it("a short key compares the untruncated key first and suffixes only when the content differs", () => {
    const offer: Record<string, Dataset> = { order12_total: scalar(5) };
    expect(readingId("order12_total", scalar(5), offer)).toBeNull();
    expect(readingId("order12_total", scalar(6), offer)).toBe("order12_total_r2");
    expect(readingId("order13_total", scalar(6), offer)).toBe("order13_total");
  });

  it("a record that changes back (A, B, A) is a third reading, compared with the latest only, never dropped as the first", () => {
    const offer: Record<string, Dataset> = { order12_total: scalar(5) };
    offer[readingId("order12_total", scalar(6), offer)!] = scalar(6);
    expect(readingId("order12_total", scalar(5), offer)).toBe("order12_total_r3");
    offer.order12_total_r3 = scalar(5);
    // The same as the latest reading again: nothing new.
    expect(readingId("order12_total", scalar(5, "2026-12-17T12:00:00.000Z"), offer)).toBeNull();
    // Equal to an earlier, not the latest, reading: a new one again (A, B, A, B).
    expect(readingId("order12_total", scalar(6), offer)).toBe("order12_total_r4");
  });
});
