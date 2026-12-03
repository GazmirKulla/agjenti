import { describe, expect, it } from "vitest";
import { actionCounts, auditActions, auditScores, averageScore, structuralScore, weightedScore } from "./architecture";

describe("architecture audit report", () => {
  it("weights add up to the whole and the overall score follows the weights", () => {
    expect(auditScores.reduce((sum, s) => sum + s.weight, 0)).toBeCloseTo(1);
    expect(weightedScore([
      { area: "a", weight: 0.75, score: 8, confidence: "e lartë", summary: "", good: [], bad: [], toNine: "" },
      { area: "b", weight: 0.25, score: 4, confidence: "e lartë", summary: "", good: [], bad: [], toNine: "" },
    ])).toBe(7);
    // The second audit's overall score, as in docs/audits/architecture/scores.json.
    expect(weightedScore()).toBe(6.49);
    expect(averageScore(structuralScore)).toBe(6.8);
  });

  it("keeps scores in range and every action unique and counted", () => {
    expect(auditScores.every(s => s.score >= 0 && s.score <= 10 && s.summary && s.toNine)).toBe(true);
    expect(new Set(auditActions.map(a => a.id)).size).toBe(auditActions.length);
    expect(auditActions.every(a => a.id.startsWith(a.priority))).toBe(true);
    const n = actionCounts();
    expect(n.po + n.pjes + n.jo).toBe(auditActions.length);
  });
});
