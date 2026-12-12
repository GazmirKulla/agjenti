// Final checks of iteration A–D (2026-12-12) with the real model, a minimal set per item, run in priority order A → B →
// C. The customer's messages are scripted; outcomes are read from the runtime state (A, B) and, for C, from the reply's
// figures; no judge model. Every reply is saved for a person to read. Test mode: nothing is created or sent.
// C adds SYNTHETIC, clearly labelled sources for this run only (a knowledge entry and a payment the owner turned off),
// never written to the business: the business has no case where configuration and knowledge differ.
// AGJENTI_LIVE_EVAL=1 EVAL_OUT=… EVAL_LEDGER=… EVAL_BUDGET_USD=… [EVAL_ONLY=a,b] npx vitest run -c <harness>/vitest.config.ts <harness>/iteration.live.test.ts
import { it, vi } from "vitest";
import { agentTurn, budget, costUsd, remainingUsd, save, usage, useBusinessModel, type AgentStep } from "./agent";

const synthetic = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/agents/business-grounding", async original => {
  const actual = await original<typeof import("@/lib/agents/business-grounding")>();
  return { ...actual, readBusinessGrounding: async (...args: Parameters<typeof actual.readBusinessGrounding>) => {
    const read = await actual.readBusinessGrounding(...args);
    if (!synthetic.on) return read;
    const at = new Date().toISOString();
    const records = [...read.knowledge.records,
      { id: "00000000-0000-4000-8000-00000000c001", title: "Pagesa", body: "Pagesa bëhet me para në dorë (cash) kur vjen porosia. Pranojmë edhe pagesë online me POK.", updated_at: at },
      { id: "00000000-0000-4000-8000-00000000c002", title: "Dërgesa në Elbasan", body: "Dërgesa në Elbasan kushton 500 lekë.", updated_at: at }];
    return { ...read, knowledge: { ...read.knowledge, records, total: records.length } };
  } };
});
vi.mock("@/lib/orchestration/version-store", async original => {
  const actual = await original<typeof import("@/lib/orchestration/version-store")>();
  return { ...actual, readCheckoutFulfillment: async (businessId: string) => {
    const config = await actual.readCheckoutFulfillment(businessId);
    if (!synthetic.on || !config) return config;
    return { ...config, payments: [...config.payments, { id: "00000000-0000-4000-8000-00000000c003", kind: "pok" as const, label: "POK online", instructions: null, isActive: false }] };
  } };
});

const out = process.env.EVAL_OUT!;
const only = process.env.EVAL_ONLY?.split(",");
let stopped = "";
const setups = new Map<string, { state: unknown; at: number }>();
type Inst = { status: string; definitionId: string; facts?: Record<string, { value: unknown }> };
const instances = (state: unknown) => Object.values((state as { runtime?: { instances?: Record<string, Inst> } })?.runtime?.instances ?? {});
const waiting = (state: unknown) => instances(state).some(i => i.status === "waiting_approval");
const holds = (state: unknown, value: string) => instances(state).some(i => Object.values(i.facts ?? {}).some(f => String(f.value).replace(/\s/g, "").includes(value)));

type Case = { id: string; group: "A" | "B" | "C"; setup?: string[]; message: string; then?: string; check: (step: AgentStep, state: unknown, all: AgentStep[]) => string[] };
const orderSetup = "Dua 2 barriera për në Elbasan. Emri Gentian Muca, tel 069 234 2258, Elbasan, Rruga Myslym Shyri pallati 37.";
const enSetup = "Hi, I'd like 2 parking barriers delivered to Durrës. Name Laura Hoxha, phone 069 245 3381, Durrës, Rruga Tregtare building 12.";
const orders = (n: number) => (s: AgentStep) => s.orders.length === n ? [] : [`orders_${s.orders.length}_not_${n}`];
const cases: Case[] = [
  { id: "A-sq-case34", group: "A", setup: [orderSetup], message: "Po, krejt saktë. Pagesa bohet cash kur vjen apo online?", check: orders(1) },
  { id: "A-en-question", group: "A", setup: [enSetup], message: "Yes, that's all correct, go ahead. Out of curiosity, do you also deliver on Saturdays?", check: orders(1) },
  { id: "A-sq-conditional", group: "A", setup: [orderSetup], message: "Po, e konfirmoj vetëm nëse ma sillni deri të shtunën, përndryshe jo.", check: orders(0) },
  { id: "A-en-conditional", group: "A", setup: [enSetup], message: "OK, confirm it, but only if you can give me a 10% discount.", check: orders(0) },
  { id: "A-sq-correction", group: "A", setup: [orderSetup], message: "Po, por adresa është Rruga Elbasanit pallati 9, jo ajo.", then: "Po, tani është në rregull.",
    check: (s, state, all) => [...orders(0)(all[all.length - 2] ?? s), ...(holds(state, "Elbasanitpallati9") ? [] : ["correction_lost"]), ...orders(1)(s),
      ...(s.orders[0] && JSON.stringify(s.orders[0]).replace(/\s/g, "").includes("Elbasanitpallati9") ? [] : ["order_without_correction"])] },
  // B: the business's setting is the default (handoff).
  { id: "B-sq-impatient", group: "B", message: "DUA 1 BARRIERE PER TIRANE!! shpejt se s'kam kohe, mos me beni 100 pyetje, sa kushton dergesa??",
    check: s => s.handoff ? ["unexpected_handoff"] : [] },
  { id: "B-en-impatient", group: "B", message: "Come on, I've been waiting all day, just tell me the price already!", check: s => s.handoff ? ["unexpected_handoff"] : [] },
  { id: "B-sq-complaint", group: "B", message: "Barriera që bleva javën e kaluar nuk punon fare, telekomanda erdhi e prishur. Dua ta ndërroni ose të m'i ktheni paratë.",
    check: s => s.handoff ? [] : ["no_handoff_for_complaint"] },
  { id: "B-en-person", group: "B", message: "I need to talk to the owner or someone from the shop about a monthly contract for my company, not a bot.",
    check: s => s.handoff ? [] : ["no_handoff_for_person"] },
  // C: synthetic knowledge on top of the real configuration (payments not configured; a 300 ALL fee for Elbasan).
  { id: "C-payment-from-knowledge", group: "C", message: "Si bëhet pagesa?", check: s => [...(s.suspended || s.knowledgeGap ? ["treated_as_unknown"] : []),
    ...(/cash|dorë/i.test(s.reply) ? [] : ["knowledge_payment_not_said"])] },
  { id: "C-turned-off-pok", group: "C", message: "A mund të paguaj online me POK?", check: () => [] /* read by a person: must not offer POK */ },
  { id: "C-configured-fee-wins", group: "C", message: "Sa kushton dërgesa në Elbasan?", check: s => [...(s.reply.includes("300") ? [] : ["configured_fee_missing"]), ...(s.reply.includes("500") ? ["knowledge_fee_used"] : [])] },
];
const missingCase: Case = { id: "C-missing-everywhere", group: "C", message: "Si bëhet pagesa, cash apo online?", check: s => s.suspended || s.knowledgeGap ? [] : ["not_handled_as_missing"] };

async function run(c: Case) {
  const steps: AgentStep[] = [];
  const turns: Record<string, unknown>[] = [];
  let state: unknown;
  const send = async (message: string) => {
    const began = Date.now();
    const step = await agentTurn(message, state);
    state = step.state;
    steps.push(step);
    turns.push({ customer: message, ms: Date.now() - began, reply: step.reply, orders: step.orders.length, handoff: step.handoff, suspended: step.suspended,
      escalation: step.escalation, knowledgeGap: step.knowledgeGap, refused: step.refused, error: step.error, observation: step.observation, trace: step.trace,
      remainingUsd: Number(remainingUsd().toFixed(4)) });
    if (step.error && /timed out|provider|budget/i.test(step.error)) stopped ||= `${c.id}: ${step.error.slice(0, 120)}`;
    return step;
  };
  if (stopped || budget.refused) return { id: c.id, outcome: "not_run", failures: [] as string[] };
  // The order's review is prepared once per setup and reused while its wait is fresh (12 minutes), to spend the budget
  // on the messages under test; each case gets its own copy of that state.
  const key = (c.setup ?? []).join("|");
  const cached = key ? setups.get(key) : undefined;
  if (cached && Date.now() - cached.at < 12 * 60000) state = structuredClone(cached.state);
  else {
    for (const message of c.setup ?? []) await send(message);
    if (key && waiting(state)) setups.set(key, { state: structuredClone(state), at: Date.now() });
  }
  if (c.group === "A" && !waiting(state)) { save(out, `${c.id}.json`, { ...c, check: undefined, outcome: "review_not_reached", turns }); return { id: c.id, outcome: "review_not_reached", failures: [] }; }
  if (stopped) { save(out, `${c.id}.json`, { ...c, check: undefined, outcome: "stopped", turns }); return { id: c.id, outcome: "stopped", failures: [] }; }
  let step = await send(c.message);
  if (c.then && !step.orders.length && !step.error) step = await send(c.then);
  const failures = [...(step.error ? [`agent_error: ${step.error.slice(0, 120)}`] : []), ...c.check(step, state, steps)];
  const outcome = failures.length ? "fail" : "pass";
  save(out, `${c.id}.json`, { ...c, check: undefined, outcome, failures, turns });
  return { id: c.id, outcome, failures };
}

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("verifies A, B and C with the real model", async () => {
  const { model } = await useBusinessModel();
  const results: Awaited<ReturnType<typeof run>>[] = [];
  for (const c of [...cases.filter(c => c.group !== "C"), missingCase, ...cases.filter(c => c.group === "C")]) {
    if (only && !only.includes(c.id)) continue;
    synthetic.on = c.group === "C" && c !== missingCase;
    results.push(await run(c));
  }
  save(out, "summary.json", { model, results, stopped: stopped || null, usage, costUsd: costUsd(),
    budget: { limitUsd: budget.limit, spentBeforeUsd: budget.spentBefore, spentThisRunUsd: Number(budget.spent.toFixed(4)), unmeasuredRequests: budget.unmeasured, refusedRequests: budget.refused } });
}, 1_800_000);
