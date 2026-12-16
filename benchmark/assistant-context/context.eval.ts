/**
 * Context-architecture benchmark (README.md). Deterministic: no model call, no database, no network, no API key read.
 * Prints the summary; writes every row to CONTEXT_BENCH_OUT when set.
 *   npx vitest run --config benchmark/assistant-context/vitest.config.ts
 * The assertions are the structural guarantees the research recommendation rests on; exact character counts are
 * printed, not asserted, because any prompt or contract edit moves them.
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CONTEXT_SCENARIOS } from "./scenarios";
import { CANDIDATES, measure, staticParts, summarize } from "./measure";

const parts = staticParts();
const result = summarize(parts);

it("prints and keeps the measurement", () => {
  if (process.env.CONTEXT_BENCH_OUT) writeFileSync(process.env.CONTEXT_BENCH_OUT, JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ parts: result.parts, summary: result.summary }, null, 1));
  expect(CONTEXT_SCENARIOS).toHaveLength(63);
});

it("no candidate takes a full contract away from a capability that is available", () => {
  for (const row of result.rows) expect(row.availableWithFullContract, `${row.candidate} ${row.scenario}`).toBe(row.availableNeeds);
});

it("F and B+F explain every unavailable need compactly; C explains none", () => {
  for (const row of result.rows.filter(r => r.candidate === "F" || r.candidate === "B+F")) expect(row.unavailableExplained, row.scenario).toBe(row.unavailableNeeds);
  expect(result.rows.filter(r => r.candidate === "C").reduce((n, r) => n + r.unavailableExplained, 0)).toBe(0);
});

it("the safety and confirmation text is the same in every candidate (only the tenant label and the editor part move)", () => {
  for (const row of result.rows) expect(row.safetyTextIntact, `${row.candidate} ${row.scenario}`).toBe(true);
});

it("a hidden or shown section never changes what any candidate offers", () => {
  for (const sc of CONTEXT_SCENARIOS.filter(s => s.profile.hidden || s.profile.shown)) {
    const plain = { ...sc, profile: { ...sc.profile, hidden: undefined, shown: undefined } };
    for (const c of CANDIDATES) expect(measure(sc, c, parts), `${c} ${sc.id}`).toEqual({ ...measure(plain, c, parts), scenario: sc.id });
  }
});

it("fulfillment stays available with Orders hidden, and workflow readers follow the agents module", () => {
  const row = (id: string, c: string) => result.rows.find(r => r.scenario === id && r.candidate === c)!;
  for (const c of CANDIDATES) expect(row("fulfillment-orders-hidden", c)).toMatchObject({ availableNeeds: 2, availableWithFullContract: 2, unavailableNeeds: 0 });
  expect(row("workflow-without-agents", "F")).toMatchObject({ availableNeeds: 1, unavailableNeeds: 2, unavailableExplained: 2 });
});

it("no candidate adds a model call; static-first (B, B+F) lengthens the stable prefix of its own content", () => {
  for (const row of result.rows) expect(row.extraModelCalls).toBe(0);
  for (const group of Object.values(result.summary)) {
    expect(group.B.medianClassPrefix).toBeGreaterThan(group.A.medianClassPrefix);
    expect(group["B+F"].medianClassPrefix).toBeGreaterThan(group.F.medianClassPrefix);
    expect(group.B.medianUniversalPrefix).toBeGreaterThan(group.A.medianUniversalPrefix);
  }
});
