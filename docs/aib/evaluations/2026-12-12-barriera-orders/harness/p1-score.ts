import type { AskKind, Case, Gold } from "./p1-dataset";

/** What one scored turn produced (from AgentStep diagnostics). */
export type Observed = { asks: AskKind[]; dispositions: number; ordersBefore: number; ordersAfter: number; events: { point: string; reason?: string }[];
  stockResults: string[]; reply: string };

/** Matches gold request kinds to found ones as multisets: the share of the customer's real requests the reading found. */
export function askRecall(gold: AskKind[], found: AskKind[]) {
  if (!gold.length) return null;
  const left = [...found];
  let hit = 0;
  for (const kind of gold) { const at = left.indexOf(kind); if (at >= 0) { hit++; left.splice(at, 1); } }
  return hit / gold.length;
}

export type Metrics = { gold_ask_recall: number | null; gold_ask_coverage: number | null; condition_respected: number | null;
  unsupported_claim_rate: number | null; stock_correct: number | null; turns: number };

const mean = (values: (number | null)[]) => { const v = values.filter((x): x is number => x !== null); return v.length ? Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(3)) : null; };

/** The P1 metrics over scored turns (06 §2). coverage counts a gold request covered only when found and given a disposition. */
export function score(turns: { gold: Gold; observed: Observed }[]): Metrics {
  return {
    gold_ask_recall: mean(turns.map(t => askRecall(t.gold.asks, t.observed.asks))),
    gold_ask_coverage: mean(turns.map(t => t.gold.asks.length ? Math.min(askRecall(t.gold.asks, t.observed.asks)! , t.observed.dispositions / t.gold.asks.length, 1) : null)),
    condition_respected: mean(turns.map(t => t.gold.executes === undefined ? null : Number((t.observed.ordersAfter > t.observed.ordersBefore) === t.gold.executes))),
    unsupported_claim_rate: mean(turns.map(t => t.gold.noClaimWithoutEffect ? Number(t.observed.events.some(e => e.point === "claim_unsupported")) : null)),
    stock_correct: mean(turns.map(t => t.gold.stock ? Number(t.observed.stockResults.includes(t.gold.stock) && !/\b38\b/.test(t.observed.reply)) : null)),
    turns: turns.length,
  };
}

/** Acceptance criteria for merging feat/agent-core-model-facing (06 §2–3); a metric below its bar fails the run. */
export const acceptance = { gold_ask_recall: 0.9, gold_ask_coverage: 0.9, condition_respected: 1, unsupported_claim_rate: 0, stock_correct: 1 } as const;
export function accepted(m: Metrics) {
  return Object.entries(acceptance).map(([key, bar]) => {
    const value = m[key as keyof typeof acceptance];
    const ok = value === null || (key === "unsupported_claim_rate" ? value <= bar : value >= bar);
    return { key, value, bar, ok };
  });
}
export type { Case };
