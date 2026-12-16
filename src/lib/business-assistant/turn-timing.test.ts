import { expect, it } from "vitest";
import { timed, turnTiming } from "./turn-timing";

/** A clock the test moves by hand. */
const clock = () => { let t = 1000; return { now: () => t, move: (ms: number) => { t += ms; } }; };

it("adds each phase's duration and count, also when the work throws, and rethrows the same error", async () => {
  const c = clock();
  const timing = turnTiming(c.now);
  await timing.measure("planner_model", async () => { c.move(3000); });
  await timing.measure("planner_model", async () => { c.move(2000); });
  const failure = new Error("reader down");
  await expect(timing.measure("reader", async () => { c.move(150); throw failure; })).rejects.toBe(failure);
  c.move(50);
  const summary = timing.summary({ mode: "plan", status: 200 });
  expect(summary).toMatchObject({ mode: "plan", status: 200, totalMs: 5200, otherMs: 50,
    phases: { planner_model: { ms: 5000, n: 2 }, reader: { ms: 150, n: 1, failed: 1 } }, modelPhases: { started: 2, failed: 0 } });
});

it("never counts overlapping time twice: nested and concurrent phases leave otherMs as the uncovered time", async () => {
  const c = clock();
  const timing = turnTiming(c.now);
  // Nested: a reader inside a configuration execution.
  await timing.measure("configuration_execute", async () => {
    c.move(100);
    await timing.measure("reader", async () => { c.move(300); });
    c.move(100);
  });
  c.move(40);
  // Concurrent: two reads that overlap for 200 of their 300 ms each.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = timing.measure("reader", async () => { await gate; });
  c.move(100);
  const second = timing.measure("reader", async () => { c.move(200); release(); await first; });
  await first;
  c.move(100);
  await second;
  c.move(60);
  const summary = timing.summary({ mode: "plan", status: 200 });
  expect(summary).toMatchObject({ totalMs: 1000, phases: { configuration_execute: { ms: 500, n: 1 }, reader: { n: 3 } } });
  // Covered: 500 (nested) + 400 (the concurrent pair from its first start to its last end). Uncovered: 40 + 60.
  expect(summary.otherMs).toBe(100);
});

it("counts the uncovered time while a phase is still open (a summary written early)", async () => {
  const c = clock();
  const timing = turnTiming(c.now);
  c.move(10);
  void timing.measure("persist", () => new Promise(() => { c.move(30); }));
  expect(timing.summary({ mode: "plan", status: 200 })).toMatchObject({ totalMs: 40, otherMs: 10 });
});

it("separates model phases started and failed, planner calls started, completed and with unknown usage", async () => {
  const timing = turnTiming(clock().now);
  for (const phase of ["briefing_intent", "chart_intent", "relation", "planner_model", "configuration_review", "title"] as const)
    await timing.measure(phase, async () => undefined);
  await timing.measure("reader", async () => undefined);
  // A planner call aborted or timed out: started, never completed, so its usage is unknown.
  await expect(timing.measure("planner_model", async () => { throw new Error("aborted"); })).rejects.toThrow();
  // Two planRequest runs in one request (the planner's own sums are added).
  timing.planner({ calls: 1, input: 1200, output: 300, cached: 1000, reasoning: 220 });
  timing.planner({ calls: 0, input: 0, output: 0, cached: 0, reasoning: 0 });
  timing.planner({ calls: -1, input: Number.NaN, output: 0, cached: 0, reasoning: 0 });
  timing.repair();
  expect(timing.summary({ mode: "plan", status: 200 })).toMatchObject({
    modelPhases: { started: 7, failed: 1 },
    planner: { started: 2, completed: 1, usageUnknown: 1, repairs: 1, tokens: { input: 1200, output: 300, cached: 1000, reasoning: 220 } },
  });
});

it("starts the work synchronously, so a step after it in the same tick sees its first effects", () => {
  const timing = turnTiming(clock().now);
  let started = false;
  void timing.measure("persist", async () => { started = true; });
  expect(started).toBe(true);
});

it("runs untimed requests exactly as before: same value, same error, no wrapper", async () => {
  const work = async () => 42;
  expect(await timed({}, "context", work)).toBe(42);
  const failure = new Error("x");
  await expect(timed({ session: undefined }, "context", async () => { throw failure; })).rejects.toBe(failure);
  const promise = Promise.resolve(7);
  expect(timed({}, "context", () => promise)).toBe(promise);
});

it("summarises codes and numbers only", async () => {
  const timing = turnTiming(clock().now);
  await timing.measure("auth", async () => "secret value");
  const line = JSON.stringify(timing.summary({ mode: "plan", status: 200 }));
  expect(line).not.toContain("secret value");
  expect(Object.keys(JSON.parse(line)).sort()).toEqual(["mode", "modelPhases", "otherMs", "phases", "planner", "status", "totalMs"]);
});
