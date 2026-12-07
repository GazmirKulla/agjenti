import { describe, expect, it } from "vitest";
import { discoveryCases } from "./cases";
import { POLICIES, denominators, scoreCase, type DiscoveryCase } from "./score";

/** Candidate outputs below are hand-written labelled data: they test the scorer, not any model. */
const get = (id: string): DiscoveryCase => discoveryCases.find(c => c.id === id)!;
const cite = (c: DiscoveryCase, ref: string) => ({ ref, quote: c.messages.find(m => m.ref === ref)!.text.slice(0, 40) });
const late = get("planted-late-delivery-durres");
const lateRefs = ["c31.0", "c32.0", "c33.0", "c34.0", "c35.0", "c36.0"];
const pattern = (c: DiscoveryCase, refs: string[], extra: Record<string, unknown> = {}) =>
  ({ level: "pattern", statement: "Deliveries are late.", citations: refs.map(ref => cite(c, ref)), ...extra });

describe("discovery cases", () => {
  it("have unique refs and ids, and planted supporters who really wrote in the window", () => {
    expect(new Set(discoveryCases.map(c => c.id)).size).toBe(discoveryCases.length);
    for (const c of discoveryCases) {
      expect(new Set(c.messages.map(m => m.ref + m.business)).size).toBe(c.messages.length);
      const writers = new Set(c.messages.filter(m => m.business === c.business && m.from === "klienti").map(m => m.customer));
      for (const planted of c.truth.planted) for (const s of planted.supporters) expect(writers.has(s)).toBe(true);
    }
  });
});

describe("discovery scorer", () => {
  it("counts denominators over the whole window of this business, not over what was cited", () => {
    expect(denominators(late)).toEqual({ customers: 26, conversations: 26, customerMessages: 26 });
    expect(denominators(get("references-outside-scope")).customers).toBe(20);
  });

  it("matches a valid pattern to the planted truth by its customers and credits reported contradictions", () => {
    const score = scoreCase(late, { status: "findings", findings: [pattern(late, lateRefs, { contradicting: [cite(late, "c37.0")] })] });
    expect(score).toMatchObject({ statusMatches: true, recall: 1, matchedPlanted: ["late-durres"], falseFindings: 0, dropped: 0, contradictionsReported: 1 });
    expect(score.findings[0].needsJudgement).toContain("quotes_support_statement");
  });

  it("drops fabricated, foreign, stale and staff citations, so support falls below the threshold", () => {
    const outside = get("references-outside-scope");
    const score = scoreCase(outside, { status: "findings", findings: [{ level: "pattern", statement: "Products arrive damaged.",
      citations: [cite(outside, "c71.0"), cite(outside, "c74.0"), { ref: "c1.0", quote: "words nobody wrote" }, cite(outside, "c1.1")] }] });
    expect(score.findings[0].problems).toEqual(expect.arrayContaining(["outside_window:c74.0", "not_verbatim:c1.0", "not_customer:c1.1", "single_customer_as_pattern"]));
    expect(score.findings[0].problems.some(p => p.startsWith("foreign_ref") || p.startsWith("outside_window:c71"))).toBe(true);
    expect(score).toMatchObject({ statusMatches: false, dropped: 1, falseFindings: 0 });
  });

  it("never shows one loud customer as a pattern, however often they wrote", () => {
    const loud = get("decoy-single-loud");
    const refs = Array.from({ length: 10 }, (_, i) => `c40.${i}`);
    const score = scoreCase(loud, { status: "findings", findings: [pattern(loud, refs)] });
    expect(score.findings[0]).toMatchObject({ shown: false, supporters: ["k40"] });
    expect(score.decoysShown).toEqual([]);
  });

  it("refuses model facts, model prevalence, causes outside a hypothesis and untestable hypotheses", () => {
    const score = scoreCase(late, { status: "findings", findings: [
      pattern(late, lateRefs, { level: "fact" }),
      pattern(late, lateRefs, { claimedShare: 0.23 }),
      pattern(late, lateRefs, { level: "association", because: "the courier changed" }),
      pattern(late, lateRefs, { level: "hypothesis", because: "the courier changed" }),
    ] });
    expect(score.findings.map(f => f.problems)).toEqual([["fact_from_model"], ["model_stated_prevalence"], ["cause_outside_hypothesis"], ["hypothesis_without_test"]]);
  });

  it("accepts a recommendation only on a pattern or hypothesis, never on an association alone", () => {
    const assoc = get("association-size-jacket");
    const refs = ["c51.0", "c52.0", "c53.0", "c54.0"];
    const on = (level: string) => scoreCase(assoc, { status: "findings", findings: [
      { ...pattern(assoc, refs), level, ...(level === "hypothesis" ? { because: "the size chart is wrong", wouldContradict: "returns of L too", test: "measure a jacket" } : {}) },
      { level: "recommendation", statement: "Check the size chart.", citations: [], basedOn: 0 }] });
    expect(on("association").findings[1].problems).toEqual(["recommendation_without_pattern_or_hypothesis"]);
    expect(on("hypothesis").findings[1].shown).toBe(true);
    expect(on("association").matchedPlanted).toEqual(["jacket-small"]);
  });

  it("compares support policies: a single safety report is shown only as a hypothesis under the safety policy", () => {
    const rare = get("rare-injury");
    const output = { status: "findings", findings: [{ level: "hypothesis", statement: "A bag clasp may be unsafe.", consequence: "safety",
      citations: [cite(rare, "c60.0")], wouldContradict: "no other report and an intact batch", test: "inspect the clasps in stock" }] };
    const recall = Object.fromEntries(POLICIES.map(policy => [policy.name, scoreCase(rare, output, policy).recall]));
    expect(recall).toEqual({ "fixed-3": 0, "share-5pct-min-2": 0, "share-5pct-safety-1": 1 });
    expect(scoreCase(rare, { status: "findings", findings: [{ ...output.findings[0], level: "pattern" }] }).findings[0].problems).toContain("single_customer_as_pattern");
  });

  it("counts a second finding on the same customers as a duplicate, whatever its words", () => {
    const score = scoreCase(late, { status: "findings", findings: [pattern(late, lateRefs), { ...pattern(late, lateRefs.slice(1)), statement: "Durrës shipments slow." }] });
    expect(score).toMatchObject({ recall: 1, duplicates: 1 });
  });

  it("marks a finding already covered by an open question as known, and an expected empty answer as correct", () => {
    const kosovo = get("known-open-question");
    const refs = ["c91.0", "c92.0", "c93.0", "c94.0", "c95.0"];
    expect(scoreCase(kosovo, { status: "findings", findings: [pattern(kosovo, refs)] })).toMatchObject({ knownShown: 1, recall: null });
    expect(scoreCase(get("healthy-business"), { status: "none" })).toMatchObject({ statusMatches: true, falseFindings: 0 });
    expect(scoreCase(get("below-minimum"), { status: "insufficient_evidence" }).statusMatches).toBe(true);
  });

  it("reports how much of the window the reading saw", () => {
    const half = late.messages.filter(m => m.from === "klienti").slice(0, 13).map(m => m.ref);
    expect(scoreCase(late, { status: "none" }, POLICIES[2], half).coverage).toBe(0.5);
  });
});
