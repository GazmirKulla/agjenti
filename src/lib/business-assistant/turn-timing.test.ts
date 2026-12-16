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
    phases: { planner_model: { ms: 5000, n: 2 }, reader: { ms: 150, n: 1 } }, modelCalls: 2 });
});

it("counts model calls from every model phase, and planner tokens with the reasoning part", async () => {
  const timing = turnTiming(clock().now);
  for (const phase of ["briefing_intent", "chart_intent", "relation", "planner_model", "configuration_review", "title"] as const)
    await timing.measure(phase, async () => undefined);
  await timing.measure("reader", async () => undefined);
  timing.plannerTokens({ input_tokens: 1200, output_tokens: 300, input_tokens_details: { cached_tokens: 1000 }, output_tokens_details: { reasoning_tokens: 220 } });
  timing.plannerTokens({ input_tokens: 800, output_tokens: 100 });
  timing.plannerTokens(null);
  timing.plannerTokens({ input_tokens: "many", output_tokens: -4 });
  timing.repair();
  expect(timing.summary({ mode: "plan", status: 200 })).toMatchObject({
    modelCalls: 6, plannerRepairs: 1, plannerTokens: { input: 2000, output: 400, cached: 1000, reasoning: 220 },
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
  expect(Object.keys(JSON.parse(line)).sort()).toEqual(["mode", "modelCalls", "otherMs", "phases", "plannerRepairs", "plannerTokens", "status", "totalMs"]);
});
