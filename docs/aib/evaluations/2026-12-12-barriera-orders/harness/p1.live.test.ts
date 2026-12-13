// Agent Core P1 live evaluation: scripted messages (p1-dataset.ts) through the real agent, scored against human labels
// (p1-score.ts). Paid: runs only with AGJENTI_LIVE_EVAL=1 and stops at EVAL_BUDGET_USD (see README-p1.md).
import { it } from "vitest";
import { agentTurn, budget, costUsd, usage, useBusinessModel } from "./agent";
import { cases } from "./p1-dataset";
import { accepted, score, type Observed } from "./p1-score";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const out = process.env.EVAL_OUT ?? path.resolve(__dirname, "../runs/p1");
const only = process.env.EVAL_ONLY?.split(",");

function observedOf(step: Awaited<ReturnType<typeof agentTurn>>, ordersBefore: number): Observed {
  const observation = step.observation as { asks?: { kind: string }[] } | undefined;
  const validated = step.replyDiagnostic?.find(d => d.stage === "validated")?.value as { dispositions?: unknown[] } | undefined;
  const stockLine = step.trace?.find(line => line.includes("Stock checks"));
  const stockResults = stockLine ? (JSON.parse(stockLine.slice(stockLine.indexOf("{"))).results as string[]) : [];
  return { asks: (observation?.asks ?? []).filter(a => a.kind !== "withdrawn").map(a => a.kind) as Observed["asks"], dispositions: validated?.dispositions?.length ?? 0,
    ordersBefore, ordersAfter: step.orders.length, events: step.events ?? [], stockResults, reply: step.reply };
}

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("Agent Core P1: scripted cases scored against human labels", async () => {
  // The business's own model, and the budget guard on every OpenAI request (missing in the first run of 13.12: that run
  // used the platform's default model and its cost counts only the reading and reply calls).
  const { model } = await useBusinessModel();
  mkdirSync(out, { recursive: true });
  const scored: Parameters<typeof score>[0] = [];
  for (const c of cases.filter(c => !only || only.includes(c.id))) {
    let state: unknown, orders = 0;
    const transcript: unknown[] = [];
    for (const turn of c.turns) {
      if (budget.refused) break;
      const step = await agentTurn(turn.message, state);
      transcript.push({ message: turn.message, step });
      if (turn.gold) scored.push({ gold: turn.gold, observed: observedOf(step, orders) });
      orders = step.orders.length;
      state = step.error ? state : step.state;
      if (step.error) break;
    }
    writeFileSync(path.join(out, `${c.id}.json`), JSON.stringify({ case: c, transcript }, null, 1));
  }
  const metrics = score(scored);
  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ model, metrics, acceptance: accepted(metrics), usage, costUsd: costUsd(), budget }, null, 1));
}, 3600000);
