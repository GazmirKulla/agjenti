/**
 * Context-architecture benchmark (README.md). Deterministic: no model call, no database, no network, no API key read.
 * Prints the summary; writes every row to CONTEXT_BENCH_OUT when set.
 *   npx vitest run --config benchmark/assistant-context/vitest.config.ts
 * The assertions are the structural results the research report rests on (coverage, discoverability, extra steps,
 * ordering of sizes); exact character counts are printed, not asserted, because any prompt or contract edit moves them.
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CONTEXT_SCENARIOS } from "./scenarios";
import { summarize } from "./measure";

it("measures the first planner call under each architecture candidate", () => {
  const result = summarize();
  const { summary: s } = result;
  if (process.env.CONTEXT_BENCH_OUT) writeFileSync(process.env.CONTEXT_BENCH_OUT, JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ parts: result.parts, stablePrefix: result.stablePrefix, summary: s }, null, 1));

  const n = CONTEXT_SCENARIOS.length;
  expect(n).toBe(26);
  // A and B carry everything: every need has its full contract, nothing is lost, no extra step.
  for (const a of ["A", "B"] as const) expect(s[a]).toMatchObject({ fullOperations: n, fullReaders: n, discoverable: n, extraSteps: 0 });
  // B is A's content in another order: same size, a longer stable prefix.
  expect(s.B.medianChars).toBe(s.A.medianChars);
  expect(result.stablePrefix.B).toBeGreaterThan(result.stablePrefix.A + result.parts.operationsFull);
  // C and F withhold full contracts only in the two disabled scenarios; C also loses them from view, F keeps them listed.
  for (const a of ["C", "F"] as const) expect(s[a]).toMatchObject({ fullOperations: n - 1, fullReaders: n - 1, extraSteps: 0 });
  expect(s.C.discoverable).toBe(n - 2);
  expect(s.F.discoverable).toBe(n);
  // D keeps everything discoverable but most needs cost an extra planner attempt.
  expect(s.D.discoverable).toBe(n);
  expect(s.D.extraSteps).toBeGreaterThan(n / 2);
  // Filtering shrinks the first call by about a third; F costs a little more than C for the compact unavailable list.
  expect(s.F.medianChars).toBeLessThan(s.A.medianChars * 0.75);
  expect(s.C.medianChars).toBeLessThan(s.F.medianChars);
});
