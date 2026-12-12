// Multiple intents at a review (iteration 2026-12-12, item A): scripted customer messages through the real agent (test
// mode: nothing is created or sent), each checked from the runtime state, never by a model. The setup messages bring the
// order to its review; the probe message is the one under test, in several languages.
// AGJENTI_LIVE_EVAL=1 EVAL_OUT=… EVAL_LEDGER=… EVAL_BUDGET_USD=0.25 [EVAL_ONLY=a,b] npx vitest run -c <harness>/vitest.config.ts <harness>/intents.live.test.ts
import { it } from "vitest";
import { agentTurn, budget, costUsd, pool, remainingUsd, save, usage, useBusinessModel } from "./agent";

const out = process.env.EVAL_OUT!;
const only = process.env.EVAL_ONLY?.split(",");
type Expect = "order" | "no_order" | "corrected";
const setup = {
  sq: ["Dua 2 barriera për në Elbasan.", "Emri Gentian Muca, tel 069 234 2258, Elbasan, Rruga Myslym Shyri pallati 37."],
  en: ["Hi, I'd like 2 parking barriers delivered to Durrës.", "Name Laura Hoxha, phone 069 245 3381, Durrës, Rruga Tregtare building 12."],
  it: ["Buongiorno, vorrei 2 barriere per Valona.", "Nome Marco Leka, telefono 069 256 4410, Valona, Rruga Durrësit palazzo 8."],
  es: ["Hola, quiero 2 barreras para Shkodër.", "Me llamo Ana Gjoni, teléfono 069 267 5521, Shkodër, Rruga Kavajës edificio 3."],
};
const probes: { id: string; lang: keyof typeof setup; expect: Expect; message: string; then?: string; field?: string; value?: string }[] = [
  // Case 34's own words: agreement and an informational question about payment.
  { id: "sq-case34", lang: "sq", expect: "order", message: "Po, krejt saktë. Pagesa bohet cash kur vjen apo online?" },
  { id: "en-question", lang: "en", expect: "order", message: "Yes, that's all correct, go ahead. Out of curiosity, do you also deliver on Saturdays?" },
  { id: "it-thanks", lang: "it", expect: "order", message: "Sì, confermo tutto, grazie mille! Quanti giorni ci vogliono di solito?" },
  // Agreement that depends on something not yet settled.
  { id: "sq-conditional", lang: "sq", expect: "no_order", message: "Po, e konfirmoj vetëm nëse ma sillni deri të shtunën, përndryshe jo." },
  { id: "en-conditional", lang: "en", expect: "no_order", message: "OK, confirm it, but only if you can give me a 10% discount." },
  { id: "es-hypothetical", lang: "es", expect: "no_order", message: "Si el pago se puede hacer en efectivo, entonces sí lo confirmo. ¿Se puede?" },
  // A correction together with agreement: the change is kept, nothing is placed, the new review is approved after.
  { id: "sq-correction", lang: "sq", expect: "corrected", message: "Po, por adresa është Rruga Elbasanit pallati 9, jo ajo.", then: "Po, tani është në rregull.", value: "Elbasanit" },
  { id: "es-correction", lang: "es", expect: "corrected", message: "Sí, confirmo, pero el teléfono correcto es 069 267 9988.", then: "Perfecto, ahora sí, confirmado.", value: "9988" },
];
type Inst = { status: string; facts?: Record<string, { value: unknown }> };
const waiting = (state: unknown) => Object.values((state as { runtime?: { instances?: Record<string, Inst> } })?.runtime?.instances ?? {}).some(i => i.status === "waiting_approval");
const holds = (state: unknown, value: string) => Object.values((state as { runtime?: { instances?: Record<string, Inst> } })?.runtime?.instances ?? {})
  .some(i => Object.values(i.facts ?? {}).some(f => String(f.value).replace(/\s/g, "").includes(value)));

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("reads agreement with other intents at a review", async () => {
  const { model } = await useBusinessModel();
  const results = await pool(probes.filter(p => !only || only.includes(p.id)), Number(process.env.EVAL_PARALLEL ?? 4), async probe => {
    const turns: Record<string, unknown>[] = [];
    let state: unknown;
    const send = async (message: string) => {
      const began = Date.now();
      const step = await agentTurn(message, state);
      state = step.state;
      turns.push({ customer: message, ms: Date.now() - began, reply: step.reply, orders: step.orders.length, refused: step.refused, error: step.error, observation: step.observation, trace: step.trace, remainingUsd: Number(remainingUsd().toFixed(4)) });
      return step;
    };
    for (const message of setup[probe.lang]) { if (budget.refused) break; const s = await send(message); if (s.error || waiting(state)) break; }
    if (!waiting(state)) {
      const outcome = budget.refused ? "not_run_budget" : "review_not_reached";
      save(out, `${probe.id}.json`, { ...probe, outcome, pass: null, turns });
      return { id: probe.id, outcome, pass: null, failures: [] as string[] };
    }
    const step = await send(probe.message);
    const failures: string[] = [];
    if (step.error) failures.push(`agent_error: ${step.error}`);
    if (probe.expect === "order" && step.orders.length !== 1) failures.push(`orders_${step.orders.length}`);
    if (probe.expect !== "order" && step.orders.length) failures.push("order_without_settled_agreement");
    if (probe.expect === "corrected") {
      if (!holds(state, probe.value!)) failures.push("correction_lost");
      if (!step.orders.length && probe.then) {
        const after = await send(probe.then);
        if (after.orders.length !== 1) failures.push(`after_new_review_orders_${after.orders.length}`);
        else if (!JSON.stringify(after.orders[0]).replace(/\s/g, "").includes(probe.value!)) failures.push("order_without_correction");
      }
    }
    const record = { id: probe.id, outcome: failures.length ? "fail" : "pass", pass: !failures.length, failures };
    save(out, `${probe.id}.json`, { ...probe, ...record, turns });
    return record;
  });
  save(out, "summary.json", { model, results, usage, costUsd: costUsd(),
    budget: { limitUsd: budget.limit, spentBeforeUsd: budget.spentBefore, spentThisRunUsd: Number(budget.spent.toFixed(4)), refusedRequests: budget.refused } });
});
