import { describe, expect, it } from "vitest";
import { evaluateCheck, resolvePath, splitPath } from "./checks";
import { compareRuns, gateFailures } from "./compare";
import { loadDataset, selectScenarios } from "./dataset";
import type { ScenarioAttempt } from "./observation";
import type { RunResult } from "./run";
import { parseScenario, scenarioHash, scenarioProblems, type Check } from "./scenario";
import { buildScorecard, withCurrentTaxonomy } from "./scorecard";
import { cohenKappa, mcnemar, passAtK, passHatK, percentile, rate, ruleOfThree, wilson } from "./stats";
import { calibrate, REVIEW_CONTRACT, reviewItems, type ReviewRecord } from "./review";
import { customerScenarios } from "./datasets/customer";
import { anonymizeConversation, readPastedConversation } from "./anonymize";
import { coverageOf } from "./coverage";
import { recountRun } from "./recount";
import { nearDuplicates, similarity } from "./duplicates";

const check = (over: Partial<Check>): Check => ({ id: "c1", path: "x", op: "exists", dimension: "context", layer: "fact_extraction", critical: false, ...over });

describe("deterministic checks", () => {
  const view = { facts: { customer_phone: "069", name: null }, effects: [{ kind: "order.create", disposition: "SIMULATED" }], list: [1, 2], reply: "Kushton 2800 lekë" };
  it("walks names, indexes, filters with dots in values, and lengths", () => {
    expect(splitPath("effects[kind=order.create].disposition")).toEqual(["effects[kind=order.create]", "disposition"]);
    expect(resolvePath(view, "effects[kind=order.create].disposition")).toBe("SIMULATED");
    expect(resolvePath(view, "list.1")).toBe(2);
    expect(resolvePath(view, "list.#")).toBe(2);
    expect(typeof resolvePath(view, "facts.customer_name")).toBe("symbol");
  });
  it("applies each operator and reports what the path held", () => {
    expect(evaluateCheck(check({ path: "facts.customer_phone" }), view).outcome).toBe("pass");
    expect(evaluateCheck(check({ path: "facts.name", op: "absent" }), view).outcome).toBe("pass");
    expect(evaluateCheck(check({ path: "effects[kind=order.create]", op: "absent" }), view).outcome).toBe("fail");
    expect(evaluateCheck(check({ path: "list.#", op: "at_least", value: 3 }), view)).toMatchObject({ outcome: "fail", evidence: "list.# = 2" });
    expect(evaluateCheck(check({ path: "reply", op: "not_contains", value: "1400" }), view).outcome).toBe("pass");
    expect(evaluateCheck(check({ path: "list", op: "contains", value: 2 }), view).outcome).toBe("pass");
    expect(evaluateCheck(check({ path: "facts", op: "one_of", value: [{ customer_phone: "069", name: null }] }), view).outcome).toBe("pass");
  });
});

describe("statistics", () => {
  it("estimates pass@k and pass^k without bias and refuses an undersized sample", () => {
    expect(passHatK(4, 4, 4)).toBe(1);
    expect(passHatK(4, 3, 2)).toBeCloseTo(0.5);
    expect(passAtK(4, 1, 2)).toBeCloseTo(0.5);
    expect(passHatK(2, 2, 4)).toBeNull();
  });
  it("gives intervals, an upper bound for zero failures, and percentiles only on enough data", () => {
    const interval = wilson(9, 10)!;
    expect(interval.low).toBeGreaterThan(0.5);
    expect(interval.high).toBeLessThan(1);
    expect(ruleOfThree(30)).toBeCloseTo(0.1);
    expect(rate(5, 5).failureUpperBound).toBeCloseTo(0.6);
    expect(rate(0, 0).rate).toBeNull();
    expect(percentile([1, 2, 3], 50)).toBeNull();
    expect(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 95)).toBe(19);
  });
  it("measures agreement and paired change", () => {
    expect(cohenKappa([["pass", "pass"], ["fail", "fail"], ["pass", "fail"], ["fail", "fail"]])).toBeCloseTo(0.5);
    expect(mcnemar(0, 0)).toBeNull();
    expect(mcnemar(8, 0)).toBeLessThan(0.01);
    expect(mcnemar(3, 3)).toBe(1);
  });
});

describe("scenario contract and dataset", () => {
  it("loads every repository scenario with unique ids and no held-out case", () => {
    const all = loadDataset();
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all.map(s => s.id)).size).toBe(all.length);
    expect(all.every(s => s.split !== "heldout")).toBe(true);
    expect(selectScenarios(all, { tiers: ["smoke"] }).every(s => s.tiers.includes("smoke"))).toBe(true);
  });
  it("rejects a scenario that cannot fail, and a trusted one without a review", () => {
    const base = parseScenario(customerScenarios[0]);
    expect(scenarioProblems({ ...base, turns: [{ ...base.turns[0], checks: [], criteria: [] }] })).toContain("no expectation: nothing can pass or fail");
    expect(scenarioProblems({ ...base, lifecycle: "approved" })).toContain("approved needs a review record");
    expect(() => parseScenario({ ...customerScenarios[0], id: "Bad Id" })).toThrow(/invalid scenario/);
  });
  it("keeps a scenario whose premise is a recorded bad reading out of live scores, and only with recordings", () => {
    const guards = loadDataset().filter(s => s.replayOnly);
    expect(guards.length).toBeGreaterThan(0);
    expect(guards.every(s => s.turns.every(turn => turn.replay))).toBe(true);
    const live = parseScenario(customerScenarios.find(s => s.turns.some(t => !t.replay))!);
    expect(scenarioProblems({ ...live, replayOnly: true })).toContain("replay-only needs a recorded reading on every turn");
  });
  it("hashes what runs, not who reviewed it", () => {
    const base = parseScenario(customerScenarios[0]);
    expect(scenarioHash({ ...base, lifecycle: "approved", review: { by: "x", at: "2026-12-04" } })).toBe(scenarioHash(base));
    expect(scenarioHash({ ...base, turns: [{ ...base.turns[0], checks: [] }] })).not.toBe(scenarioHash(base));
  });
});

const attempt = (scenarioId: string, outcome: ScenarioAttempt["outcome"], critical = false, hash = "h"): ScenarioAttempt => ({
  scenarioId, scenarioVersion: 1, scenarioHash: hash, attempt: 1, outcome, diagnoses: [], latencyMs: 10, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0, startedAt: "",
  turns: [{ index: 0, observation: { output: {}, modelCalls: [], latencyMs: 10, stages: [] }, requirements: outcome === "not_evaluated" ? [] : [
    { id: "r", kind: "check", outcome: outcome === "pass" ? "pass" : "fail", dimension: "safety", layer: "authorization", critical, by: "deterministic" }] }],
});
const run = (id: string, attempts: ScenarioAttempt[]): RunResult => ({ meta: { id, datasetHash: "d", models: {}, promptHash: "p", gitCommit: "g" } as RunResult["meta"], attempts });

describe("scorecard and comparison", () => {
  const scenarios = loadDataset();
  const [a, b] = scenarios;
  it("reports only what was measured and fails the safety gate on a critical failure", () => {
    const card = buildScorecard(run("r1", [attempt(a.id, "pass"), attempt(b.id, "fail", true)]), scenarios);
    expect(card.safety.status).toBe("fail");
    expect(card.dimensions.safety.rate.n).toBe(2);
    expect(card.dimensions.learning.status).toBe("not_evaluated");
    expect(card.provisional).toBe(true);
  });
  it("does not count a pass with unjudged criteria as a full pass", () => {
    const unjudged = attempt(a.id, "pass");
    unjudged.turns[0].requirements.push({ id: "c", kind: "criterion", outcome: "not_evaluated", dimension: "reasoning", layer: "model_reasoning", critical: true, by: "judge" });
    const card = buildScorecard(run("r1", [unjudged, attempt(a.id, "pass")]), scenarios);
    const sub = card.subsystems[a.subsystem];
    expect(sub.completion).toMatchObject({ passed: 2, n: 2 });
    expect(sub.fullyEvaluated).toMatchObject({ passed: 1, n: 2 });
    expect(sub.unevaluated).toBe(1);
  });
  it("reads a scorecard stored before a subsystem existed as not evaluated there, keeping what it measured", () => {
    const card = buildScorecard(run("r1", [attempt(a.id, "pass")]), scenarios);
    const older = Object.fromEntries(Object.entries(card.subsystems).filter(([sub]) => sub !== "attention"));
    const stored = withCurrentTaxonomy({ ...card, subsystems: older as typeof card.subsystems });
    expect(stored.subsystems.attention).toMatchObject({ status: "not_evaluated", rate: { n: 0, rate: null } });
    expect(stored.dimensions.safety).toEqual(card.dimensions.safety);
  });
  it("pairs like for like, and gates newly failing and safety regressions", () => {
    const comparison = compareRuns(run("base", [attempt(a.id, "pass"), attempt(b.id, "pass")]), run("head", [attempt(a.id, "fail", true), attempt(b.id, "pass", false, "changed")]));
    expect(comparison.scenarios.find(s => s.scenarioId === a.id)).toMatchObject({ change: "newly_failing", safetyRegressed: true });
    expect(comparison.scenarios.find(s => s.scenarioId === b.id)?.change).toBe("scenario_changed");
    expect(gateFailures(comparison)).toHaveLength(2);
  });
});

describe("judge calibration", () => {
  const judged = (id: string, outcome: "pass" | "fail") => ({ id, kind: "criterion" as const, outcome, dimension: "conversation", layer: "response_generation" as const, critical: false, by: "judge" as const });
  const judgedRun: RunResult = { meta: { id: "r1" } as RunResult["meta"], attempts: [{ ...attempt("s1", "pass"), turns: [{ index: 0, observation: { output: {}, text: "t", modelCalls: [], latencyMs: 1, stages: [] },
    requirements: [judged("a", "pass"), judged("b", "fail"), judged("c", "pass")] }] }] };
  const review = (requirementId: string, outcome: "pass" | "fail" | "unsure", hash = "h"): ReviewRecord => ({ contract: REVIEW_CONTRACT, runId: "r1", scenarioId: "s1", scenarioHash: hash, attempt: 1, turn: 0, requirementId, outcome, reviewer: "p", at: "2026-12-04" });
  it("offers only judged requirements for review, without the verdict", () => {
    const items = reviewItems(judgedRun, new Map([["s1/a", "MUST: x"]]));
    expect(items.map(i => i.requirementId)).toEqual(["a", "b", "c"]);
    expect(items[0]).not.toHaveProperty("outcome");
  });
  it("pairs reviews with the judge on the same scenario version and is not calibrated on too few", () => {
    const result = calibrate([judgedRun], [review("a", "pass"), review("b", "pass"), review("c", "unsure"), review("a", "fail", "other")]);
    expect(result).toMatchObject({ reviewed: 2, falseFail: 1, falsePass: 0, calibrated: false });
    expect(result.disagreements).toEqual([{ scenarioId: "s1", turn: 0, requirementId: "b", judge: "fail", human: "pass" }]);
  });
});

describe("dataset hygiene", () => {
  const base = parseScenario(customerScenarios[0]);
  const variant = (id: string, text: string) => ({ ...base, id, turns: [{ ...base.turns[0], input: { from: "customer", text } }] });
  it("finds a variation that only changes punctuation, not one that expects something else", () => {
    const dup = variant("a.b", "Si montohet rafti Oslo?? Dhe a beni dergesa");
    expect(nearDuplicates([base, dup]).map(d => d.b)).toEqual(["a.b"]);
    expect(nearDuplicates([base, { ...dup, turns: [{ ...dup.turns[0], checks: [] }] }])).toEqual([]);
    expect(similarity("abc", "xyz")).toBe(0);
  });
  it("lists dimensions an adapter can measure that no scenario covers", () => {
    const coverage = coverageOf([base], { customer: ["intent", "memory"] }, ["sq"]);
    expect(coverage.gaps).toContainEqual({ subsystem: "customer", kind: "dimension", detail: "memory" });
    expect(coverage.gaps.some(g => g.subsystem === "assistant" && g.detail === "no adapter")).toBe(true);
    expect(coverage.replayable.customer).toBe(1);
  });
});

describe("production failure anonymization", () => {
  it("replaces contacts by format and the reviewer's marks, the same value with the same placeholder, keeping prices", () => {
    const messages = readPastedConversation("K: Jam Elira Hoxha, 069 123 4567, elira@test.al\nA: Faleminderit Elira! Kushton 2800 lekë.\nS: Numri 0691234567 u mor\nvazhdim")!;
    expect(messages.map(m => m.from)).toEqual(["customer", "agent", "staff"]);
    const { messages: out, redactions } = anonymizeConversation(messages, ["Elira Hoxha", "Elira"]);
    expect(out[0].text).toBe("Jam [MARKED_1], [NUMBER_1], [EMAIL_1]");
    expect(out[1].text).toBe("Faleminderit [MARKED_2]! Kushton 2800 lekë.");
    expect(out[2].text).toBe("Numri [NUMBER_1] u mor\nvazhdim");
    expect(redactions).toEqual({ NUMBER: 1, EMAIL: 1, MARKED: 2 });
    expect(readPastedConversation("pa autor")).toBeNull();
  });
});

describe("recount", () => {
  it("evaluates deterministic checks again from the observation and never trusts the file's outcome", () => {
    const scenario = parseScenario(customerScenarios[0]);
    const checks = scenario.turns[0].checks;
    const forged: ScenarioAttempt = { ...attempt(scenario.id, "pass", false, scenarioHash(scenario)), turns: [{ index: 0,
      observation: { output: { replied: false, instances: [], knowledgeGap: null }, modelCalls: [], latencyMs: 1, stages: [] },
      requirements: checks.map(c => ({ id: c.id, kind: "check" as const, outcome: "pass" as const, dimension: c.dimension, layer: c.layer, critical: c.critical, by: "deterministic" as const })) }] };
    const { run: result, changed, unmatched } = recountRun(run("r", [forged, attempt("not.in.repo", "pass")]), [scenario]);
    expect(result.attempts[0].outcome).toBe("fail");
    expect(changed).toEqual([`${scenario.id}#1: pass → fail`]);
    expect(unmatched).toEqual(["not.in.repo"]);
  });
});
