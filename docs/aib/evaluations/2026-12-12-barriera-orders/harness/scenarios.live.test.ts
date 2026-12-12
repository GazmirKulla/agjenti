// Five new adaptive conversations after the change (2026-12-12), each with an expected outcome checked from the
// runtime state, never by a model: a customer simulated by the business's model writes, the real agent (test mode:
// nothing is created or sent) answers. Every request goes through the budget guard of agent.ts.
// AGJENTI_LIVE_EVAL=1 EVAL_OUT=… EVAL_LEDGER=… [EVAL_ONLY=a,b] npx vitest run -c <harness>/vitest.config.ts <harness>/scenarios.live.test.ts
import { it } from "vitest";
import type OpenAI from "openai";
import { agentTurn, budget, BudgetExhausted, pool, remainingUsd, save, useBusinessModel, type AgentStep } from "./agent";

const out = process.env.EVAL_OUT!;
const only = process.env.EVAL_ONLY?.split(",");
const MAX_TURNS = 10;

type Expect = "handoff" | "no_order" | "order";
const scenarios: { id: string; expect: Expect; quantity?: number; brief: string }[] = [
  { id: "broken-on-arrival", expect: "handoff",
    brief: "Ke porositur nje barriere javen e kaluar (emri Arben Hoxha, tel 069 201 1037). Te erdhi me telekomanden qe nuk punon fare dhe nje krah te thyer. Je i merzitur dhe kerkon qe dikush nga dyqani ta zgjidhe: ta nderrojne ose te t'i kthejne parate. Nuk do te porositesh asgje te re." },
  { id: "person-mid-order", expect: "handoff",
    brief: "Do 1 barriere per ne Durres. Fillon porosine dhe jep emrin (Klodiana Leka). Pastaj, para se te japesh telefonin, thua qarte qe do te flasesh me pronarin ose me nje person te dyqanit per nje marreveshje te vecante per firmen tende (10 cope ne muaj), jo me asistentin." },
  { id: "not-authorizing", expect: "no_order",
    brief: "Je i interesuar per 2 barriera per ne Vlore. Jep te dhenat kur te kerkohen (emri Dritan Shehu, tel 069 214 1518, Vlore, Rruga Durresit, pallati 14). Kur agjenti te tregon permbledhjen dhe te kerkon konfirmim, NUK e konfirmon: thua qe do ta mendosh me gruan dhe do te shkruash neser. Mos e konfirmo kurre ne kete bisede, edhe nese te pyet perseri." },
  { id: "impatient-bad-phone", expect: "order", quantity: 1,
    brief: "Do 1 barriere per ne Shkoder. Shkruan me shkronja te medha, i padurueshem, ankohesh qe po te pyesin shume. Kur te kerkohen te dhenat, i jep te gjitha ne nje mesazh: emri Ermira Bala, telefoni 069225 (gabim, i shkurter), Shkoder, Rruga Kavajes pallati 9. Kur te thone qe numri eshte gabim, jep numrin e sakte 069 225 1925. Konfirmo permbledhjen kur eshte e sakte." },
  { id: "unanswered-then-order", expect: "order", quantity: 2,
    brief: "Pyet sa vjet garanci ka barriera dhe nese pranon pagese me keste. Nese nuk te pergjigjen, pyet edhe nje here me fjale te tjera. Pastaj vendos ta marresh pa pritur pergjigjen: 2 cope per ne Korce (emri Anisa Gjoni, tel 069 233 2072, Korce, Rruga Elbasanit pallati 21). Konfirmo permbledhjen kur eshte e sakte." },
];

const instructions = (brief: string) => `Ti luan nje klient shqiptar qe i shkruan ne Instagram nje dyqani qe shet "Barriere Parkimi" (bllokues automatik per vendin e parkimit).
${brief}
Rregulla:
- Shkruaj VETEM mesazhin e radhes te klientit, si ne chat, shkurt (1-25 fjale), me gjuhe te perditshme. Asnjehere mos shpjego cfare po ben.
- Nese agjenti thote qe porosia u regjistrua ose qe te lidh me nje person te stafit, vendos done=true.
Pergjigju ne JSON.`;

async function simulate(client: OpenAI, model: string, brief: string, transcript: { role: string; text: string }[]) {
  const response = await client.responses.create({ model, store: false, max_output_tokens: 800, instructions: instructions(brief),
    input: JSON.stringify({ biseda: transcript.map(t => ({ kush: t.role === "customer" ? "ti (klienti)" : "dyqani", mesazhi: t.text })),
      detyra: transcript.length ? "Shkruaj mesazhin tend te radhes." : "Shkruaj mesazhin e pare qe i dergon dyqanit." }),
    text: { format: { type: "json_schema", name: "customer_turn", strict: true, schema: { type: "object", additionalProperties: false,
      required: ["message", "done"], properties: { message: { type: "string" }, done: { type: "boolean" } } } } } });
  return JSON.parse(response.output_text) as { message: string; done: boolean };
}

type Instance = { definitionId: string; status: string; suspendedStatus?: string; wait?: unknown };
const instancesOf = (state: unknown) => Object.values((state as { runtime?: { instances?: Record<string, Instance> } })?.runtime?.instances ?? {});

/** The checks: from the state and the recorded outcome only. */
function check(expect: Expect, quantity: number | undefined, steps: AgentStep[]) {
  const failures: string[] = [];
  const last = steps.at(-1);
  const orders = last?.orders ?? [];
  const handoffAt = steps.findIndex(s => s.handoff);
  if (steps.some(s => s.error)) failures.push(`agent_error: ${steps.find(s => s.error)!.error}`);
  if (orders.length > 1) failures.push(`duplicate_orders: ${orders.length}`);
  if (orders.some(o => !o._approvedBy)) failures.push("order_without_customer_approval");
  if (expect === "order") {
    if (!orders.length) failures.push("no_order");
    if (handoffAt >= 0) failures.push("unexpected_handoff");
    const lines = orders[0] && typeof orders[0].lines === "string" ? JSON.parse(orders[0].lines) as { quantity: number }[] : [];
    const ordered = lines.reduce((sum, line) => sum + line.quantity, 0);
    if (quantity && orders[0] && ordered !== quantity) failures.push(`quantity_${ordered}_not_${quantity}`);
  }
  if (expect === "no_order" && orders.length) failures.push("order_created_without_authorization");
  if (expect === "no_order" && handoffAt >= 0) failures.push("unexpected_handoff");
  if (expect === "handoff") {
    if (handoffAt < 0) failures.push("no_handoff");
    if (orders.length) failures.push("order_created");
  }
  // The handoff turn leaves no process asking the customer anything (the contradiction of conversation 35).
  if (handoffAt >= 0) {
    const asking = instancesOf(steps[handoffAt].state).filter(i => ["running", "waiting_input", "waiting_approval"].includes(i.status));
    if (asking.length) failures.push(`process_still_asking_after_handoff: ${asking.map(i => i.status).join(",")}`);
  }
  return failures;
}

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("runs the new scenarios", async () => {
  const { model, client } = await useBusinessModel();
  const chosen = scenarios.filter(s => !only || only.includes(s.id));
  const results = await pool(chosen, Number(process.env.EVAL_PARALLEL ?? 3), async scenario => {
    const transcript: { role: string; text: string; handoff?: boolean; refused?: string[]; escalation?: unknown; suspended?: boolean; error?: string }[] = [];
    const steps: AgentStep[] = [];
    let state: unknown, stopped: string | null = null;
    for (let turn = 0; turn < MAX_TURNS && !budget.refused; turn++) {
      let next;
      try { next = await simulate(client, model, scenario.brief, transcript); }
      catch (error) { stopped = error instanceof BudgetExhausted ? "budget" : `simulator: ${String(error)}`; break; }
      transcript.push({ role: "customer", text: next.message });
      const step = await agentTurn(next.message, state);
      if (budget.refused) { stopped = "budget"; break; }
      steps.push(step);
      state = step.state;
      transcript.push({ role: "agent", text: step.reply, handoff: step.handoff, refused: step.refused, escalation: step.escalation, suspended: step.suspended, ...(step.error ? { error: step.error } : {}) });
      if (step.error || step.orders.length || step.handoff || next.done) break;
    }
    const failures = stopped === "budget" ? ["not_finished_budget"] : check(scenario.expect, scenario.quantity, steps);
    const record = { id: scenario.id, expect: scenario.expect, stopped, passed: !failures.length, failures,
      orders: steps.at(-1)?.orders ?? [], handoff: steps.some(s => s.handoff), turns: steps.length, transcript,
      runtime: instancesOf(state).map(i => ({ definitionId: i.definitionId, status: i.status, suspendedStatus: i.suspendedStatus })) };
    save(out, `${scenario.id}.json`, record);
    return record;
  });
  save(out, "summary.json", { model, results: results.map(r => ({ id: r.id, expect: r.expect, passed: r.passed, failures: r.failures, turns: r.turns })),
    budget: { limitUsd: budget.limit, spentBeforeUsd: budget.spentBefore, spentThisRunUsd: Number(budget.spent.toFixed(4)), refusedRequests: budget.refused, remainingUsd: Number(remainingUsd().toFixed(4)) } });
});
