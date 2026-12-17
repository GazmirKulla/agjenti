import { describe, expect, it } from "vitest";
import { knowledgeEvidence } from "./knowledge-evidence";

describe("a knowledge entry's evidence class comes from its stored source, never its text", () => {
  it("the owner's own entry is owner_declared, edited or not", () => {
    expect(knowledgeEvidence({ kind: "owner", capturedAt: "2026-12-01T10:00:00Z" }, null)).toEqual({ evidence: "owner_declared", origin: "owner", stale: false });
    expect(knowledgeEvidence({ kind: "owner" }, "2026-12-02T10:00:00Z").evidence).toBe("owner_declared");
  });
  it("an imported entry is what its source said until the owner edits it; never owner_declared", () => {
    for (const kind of ["website", "instagram", "conversation", "profile", "instructions", "assistant"]) {
      expect(knowledgeEvidence({ kind, evidence: "Dërgesa falas", ref: "onboarding:organized" }, null)).toEqual({ evidence: "source_declared", origin: kind, stale: false });
      expect(knowledgeEvidence({ kind }, "2026-12-07T10:00:00Z").evidence).toBe("owner_edited");
    }
  });
  it("an imported text no longer found at its source is stale, with its class unchanged", () => {
    expect(knowledgeEvidence({ kind: "website", notFoundAt: "2026-12-07T03:01:18Z" }, null)).toEqual({ evidence: "source_declared", origin: "website", stale: true });
  });
  it("no recorded source (older entries), an unknown kind or a malformed value: no class is claimed", () => {
    for (const source of [null, undefined, {}, { kind: "someone" }, "owner", ["owner"], { kind: 3 }])
      expect(knowledgeEvidence(source, "2026-12-07T10:00:00Z")).toMatchObject({ evidence: null, origin: null });
  });
  it("imported, imported-then-edited, owner-authored and unknown provenance stay four distinct outcomes", () => {
    const outcomes = [knowledgeEvidence({ kind: "website" }, null), knowledgeEvidence({ kind: "website" }, "2026-12-07T10:00:00Z"),
      knowledgeEvidence({ kind: "owner" }, null), knowledgeEvidence(null, null)].map(o => o.evidence);
    expect(outcomes).toEqual(["source_declared", "owner_edited", "owner_declared", null]);
    expect(new Set(outcomes).size).toBe(4);
  });
  it("an owner edit of an imported entry is never taken for the owner's own statement or a verification", () => {
    for (const kind of ["website", "instagram", "conversation", "profile", "instructions", "assistant"])
      expect(["owner_declared", "verified"]).not.toContain(knowledgeEvidence({ kind }, "2026-12-07T10:00:00Z").evidence);
  });
});
