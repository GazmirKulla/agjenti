import { describe, expect, it } from "vitest";
import { labelOf, summarizeExperience, type ExperienceInput } from "./experience";

const empty: ExperienceInput = { actions: [], outcomes: [], readingFeedback: [], noticeFeedback: [], findings: [], continuations: [] };
const action = (id: string, operation = "knowledge.save", state = "executed", extra: Partial<ExperienceInput["actions"][number]> = {}) =>
  ({ id, operation, sourceKind: "finding", state, continuationId: null, learningNoteId: null, ...extra });
const outcome = (actionId: string, verdict: string, sufficient = true) => ({ actionId, verdict, sufficient, execution: "confirmed" });

describe("labelOf (arithmetic over counts only)", () => {
  it.each([
    [{ improved: 1 }, "uncertain"],
    [{ improved: 2 }, "worked"],
    [{ improved: 2, no_change: 1 }, "worked"],
    [{ improved: 1, no_change: 1 }, "mixed"],
    [{ no_change: 3 }, "did_not_help"],
    [{ executed: 1, failed: 2, improved: 1 }, "failed"],
    [{ executed: 4, execution_uncertain: 2, improved: 2 }, "failed"],
  ] as const)("%j is %s", (counts, label) => expect(labelOf(counts)).toBe(label));
});

describe("summarizeExperience", () => {
  it("says nothing for an empty history", () => expect(summarizeExperience(empty).facts).toEqual([]));

  it("counts only sufficient outcomes as measured; a pending one stays pending", () => {
    const facts = summarizeExperience({ ...empty, actions: [action("a1"), action("a2"), action("a3")],
      outcomes: [outcome("a1", "improved"), outcome("a2", "improved", false), outcome("a3", "pending", false)] }).facts;
    expect(facts[0]).toMatchObject({ subject: "operation:knowledge.save", label: "uncertain", counts: { improved: 1, pending: 2 }, causal: false });
  });

  it("never claims cause: a worked operation is marked correlation (causal false) and cites its actions", () => {
    const fact = summarizeExperience({ ...empty, actions: [action("a1"), action("a2")], outcomes: [outcome("a1", "improved"), outcome("a2", "improved")] }).facts[0];
    expect(fact).toMatchObject({ ref: "x1", label: "worked", causal: false, evidence: ["action:a1", "action:a2"] });
  });

  it("separates where proposals came from and how the owner received them", () => {
    const facts = summarizeExperience({ ...empty, actions: [action("a1", "knowledge.save", "rejected"), action("a2", "knowledge.save", "executed", { continuationId: "c1" }),
      action("a3", "product.edit", "expired", { learningNoteId: "n1" })] }).facts;
    expect(facts.filter(f => f.subject.startsWith("origin:")).map(f => [f.subject, f.counts])).toEqual([
      ["origin:continuation", { approved: 1 }], ["origin:finding", { rejected: 1 }], ["origin:learning", { expired: 1 }]]);
  });

  it("reports feedback, findings and continuations as observed counts", () => {
    const facts = summarizeExperience({ ...empty, readingFeedback: [{ readingId: "r1", choice: "incorrect" }, { readingId: "r2", choice: "useful" }],
      noticeFeedback: [{ kind: "unanswered_customer", state: "dismissed" }], findings: [{ id: "f1", level: "pattern", timesObserved: 3, customers: ["a", "b", "c", "d"] }],
      continuations: [{ id: "c1", state: "concluded", resultCode: "no_action" }] }).facts;
    expect(facts.map(f => [f.subject, f.label, f.counts])).toEqual([
      ["feedback:readings", "observed", { incorrect: 1, useful: 1 }],
      ["feedback:notice:unanswered_customer", "observed", { dismissed: 1 }],
      ["findings", "observed", { level_pattern: 1, recurring: 1, customers: 4 }],
      ["continuations", "observed", { concluded: 1, code_no_action: 1 }],
    ]);
  });

  it("has a stable hash for the same history and a new one when a count changes", () => {
    const one = summarizeExperience({ ...empty, actions: [action("a1")] });
    expect(summarizeExperience({ ...empty, actions: [action("a1")] }).hash).toBe(one.hash);
    expect(summarizeExperience({ ...empty, actions: [action("a1", "knowledge.save", "failed")] }).hash).not.toBe(one.hash);
  });
});
