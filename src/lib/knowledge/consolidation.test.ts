import { describe, expect, it } from "vitest";
import { authorityOf, consolidate, identityOf, type ConsolidationEntry } from "./consolidation";

const entry = (id: string, title: string, body: string, extra: Partial<ConsolidationEntry> = {}): ConsolidationEntry =>
  ({ id, title, body, isActive: true, source: null, ownerEditedAt: null, updatedAt: "2026-12-01T00:00:00Z", ...extra });
const run = (entries: ConsolidationEntry[], more: Partial<Parameters<typeof consolidate>[0]> = {}) =>
  consolidate({ entries, lessons: [], requests: [], review: null, ...more });

describe("identityOf", () => {
  it("is the same across case, Unicode width and spacing", () =>
    expect(identityOf("Kthimet", "Brenda  14 ditëve.\n")).toBe(identityOf("KTHIMET", "Ｂrenda 14 ditëve.")));
  it("differs for texts that say the same thing in other words: meaning is the semantic review's", () =>
    expect(identityOf("Kthimet", "Brenda 14 ditëve.")).not.toBe(identityOf("Kthimet", "Mund ta ktheni deri në dy javë.")));
});

describe("consolidate", () => {
  it("groups exact duplicates and keeps the owner's own copy over an import, whatever the dates", () => {
    const items = run([
      entry("imported", "Dërgesa", "3 ditë", { source: { kind: "website" }, updatedAt: "2026-12-05T00:00:00Z" }),
      entry("owner", "dërgesa", "3  ditë", { source: { kind: "owner" }, updatedAt: "2026-11-01T00:00:00Z" }),
    ]).items;
    expect(items).toEqual([{ kind: "duplicate", target: "knowledge", refs: ["knowledge:owner", "knowledge:imported"], keep: "knowledge:owner", ranks: ["owner", "imported"] }]);
  });

  it("finds the same body under different titles once, and ignores inactive entries", () => {
    const items = run([entry("a", "A", "Pagesa me kartë."), entry("b", "B", "pagesa me kartë."), entry("c", "C", "Pagesa me kartë.", { isActive: false })]).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "duplicate", refs: ["knowledge:a", "knowledge:b"] });
  });

  it("marks an imported entry its live source no longer shows", () =>
    expect(run([entry("w", "W", "x", { source: { kind: "website", notFoundAt: "2026-12-07T03:01:18Z" } })]).items)
      .toEqual([{ kind: "outdated", ref: "knowledge:w", since: "2026-12-07T03:01:18Z", sourceKind: "website" }]));

  it("keeps the oldest of duplicate open questions (it holds the waiting customers)", () => {
    const items = run([], { requests: [{ id: "new", question: "Sa kushton dërgesa?", createdAt: "2026-12-05T00:00:00Z" },
      { id: "old", question: "sa kushton dërgesa?", createdAt: "2026-12-01T00:00:00Z" }] }).items;
    expect(items).toEqual([{ kind: "duplicate", target: "question", refs: ["request:old", "request:new"], keep: "request:old", ranks: ["unknown", "unknown"] }]);
  });

  it("cites the knowledge review's stored conflicts and does not recompute them", () => {
    expect(run([], { review: { status: "found", findings: { instructions: 2 }, checkedAt: "2026-12-08T00:00:00Z" } }).items)
      .toEqual([{ kind: "conflict", checkedAt: "2026-12-08T00:00:00Z", findings: { instructions: 2 } }]);
    expect(run([], { review: { status: "clear", findings: null, checkedAt: "2026-12-08T00:00:00Z" } }).items).toEqual([]);
  });

  it("ranks authority by provenance", () => {
    expect(authorityOf({ source: { kind: "instagram" }, ownerEditedAt: "2026-12-01T00:00:00Z" })).toBe("owner");
    expect(authorityOf({ source: { kind: "instructions" }, ownerEditedAt: null })).toBe("instructions");
    expect(authorityOf({ source: null, ownerEditedAt: null })).toBe("unknown");
  });
});
