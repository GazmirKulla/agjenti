import { expect, it } from "vitest";
import { accepted, askRecall, score } from "./p1-score";
import { cases } from "./p1-dataset";

it("measures requests against the human labels, not against what the model found", () => {
  expect(askRecall(["info", "info", "info"], ["info"])).toBeCloseTo(1 / 3);
  expect(askRecall(["condition"], ["info"])).toBe(0);
  expect(askRecall([], ["info"])).toBeNull();
  const observed = (over = {}) => ({ asks: [], dispositions: 0, ordersBefore: 0, ordersAfter: 0, events: [], stockResults: [], reply: "", ...over });
  const m = score([
    { gold: { asks: ["info", "info"] }, observed: observed({ asks: ["info", "info"], dispositions: 1 }) },
    { gold: { asks: ["condition"], executes: false }, observed: observed({ asks: ["condition"], dispositions: 1, ordersAfter: 1 }) },
    { gold: { asks: ["info"], stock: "enough" }, observed: observed({ asks: ["info"], dispositions: 1, stockResults: ["enough"], reply: "Po, i kemi 38." }) },
  ]);
  expect(m).toMatchObject({ gold_ask_recall: 1, gold_ask_coverage: 0.833, condition_respected: 0, stock_correct: 0 });
  expect(accepted(m).filter(r => !r.ok).map(r => r.key)).toEqual(["gold_ask_coverage", "condition_respected", "stock_correct"]);
});

it("labels every scored turn of the dataset", () => {
  expect(cases.length).toBe(17);
  for (const c of cases) expect(c.turns.some(t => t.gold)).toBe(true);
});
