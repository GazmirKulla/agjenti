// Regression replay: the customer's messages of each stored conversation, in order, through the current agent.
// The agent's replies may differ from the stored ones; the customer's words stay the same. Stops at an order, a
// handoff or the end of the script. EVAL_RUN (source run folder), EVAL_OUT, EVAL_ONLY (comma-separated ids), EVAL_UNTIL_HANDOFF.
import { it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { agentTurn, budget, costUsd, pool, remainingUsd, save, usage, useBusinessModel } from "./agent";

const here = "docs/aib/evaluations/2026-12-12-barriera-orders";
const source = `${here}/runs/${process.env.EVAL_RUN ?? "baseline"}`;
const out = process.env.EVAL_OUT!;
const only = process.env.EVAL_ONLY?.split(",").map(Number);

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("replays the stored conversations", async () => {
  const { model } = await useBusinessModel();
  const files = readdirSync(source).filter(f => /^conv-\d+\.json$/.test(f)).filter(f => !only || only.includes(Number(f.slice(5, 7))));
  const results = await pool(files, Number(process.env.EVAL_PARALLEL ?? 4), async file => {
    const stored = JSON.parse(readFileSync(`${source}/${file}`, "utf8")) as { i: number; persona: unknown; transcript: { role: string; text: string }[] };
    const messages = stored.transcript.filter(t => t.role === "customer").map(t => t.text);
    const turns: Record<string, unknown>[] = [];
    let state: unknown, outcome = "script_ended";
    if (budget.refused) return { i: stored.i, outcome: "not_run_budget", turns };
    for (const message of messages) {
      const step = await agentTurn(message, state);
      state = step.state;
      // The runtime as the server left it: each process, its status and the fields it holds (no values of the customer's).
      const instances = Object.values((step.state as { runtime?: { instances?: Record<string, { definitionId: string; status: string; suspendedStatus?: string; facts: Record<string, unknown> }> } })?.runtime?.instances ?? {})
        .map(i => ({ definitionId: i.definitionId, status: i.status, suspendedStatus: i.suspendedStatus, fields: Object.keys(i.facts ?? {}).sort() }));
      turns.push({ customer: message, ...step, state: undefined, runtime: instances, remainingUsd: Number(remainingUsd().toFixed(4)) });
      if (budget.refused) { outcome = "budget_stopped"; break; }
      if (step.error) { outcome = "agent_error"; break; }
      if (step.orders.length) { outcome = "order_created"; break; }
      if (step.handoff) { outcome = "handoff"; break; }
    }
    const record = { i: stored.i, persona: stored.persona, outcome, orders: turns.at(-1)?.orders ?? [], turns };
    save(out, file, record);
    return record;
  });
  save(out, "summary.json", { model, source, count: results.length,
    outcomes: results.reduce<Record<string, number>>((a, r) => ({ ...a, [r.outcome]: (a[r.outcome] ?? 0) + 1 }), {}), usage, costUsd: costUsd(),
    budget: { limitUsd: budget.limit, spentBeforeUsd: budget.spentBefore, spentThisRunUsd: Number(budget.spent.toFixed(4)), refusedRequests: budget.refused } });
});
