import { customerAdapter, type CustomerInput, type CustomerSetup } from "../adapters/customer";
import { withWorld } from "../host/world";
import type { Adapter, AdapterTurn } from "../adapters/types";

/**
 * I3, phase A (research, 2026-12-08): longitudinal episodes across CONVERSATIONS of one business, through the
 * production Customer Agent (customerAdapter: processConversation in isolated mode). Between conversations the runner
 * applies what the production writes would have left, from what the turn itself reported:
 *   - a knowledge gap the agent recorded (result.knowledgeGap) becomes an open owner question for later conversations;
 *   - the owner's answer closes it; with scope "business" it also becomes a knowledge entry (the trigger's effect),
 *     with scope "customer" it reaches only that one conversation (as a staff message), never Knowledge;
 *   - an owner correction replaces an entry.
 * The runner never decides meaning: it moves structured state. Phase B (discovery → proposal → outcome → reflection
 * over weeks) needs a writable world for the proactive tables and is not built yet.
 */
export type EpisodeStep =
  | { kind: "conversation"; id: string; turns: { text: string }[]; expect: StepExpectation }
  | { kind: "owner_answer"; questionOf: string; scope: "business" | "customer"; title: string; body: string }
  | { kind: "owner_correct"; entryId: string; title: string; body: string };
/** Deterministic, over the last turn's structured output and reply text (numbers and ids only, never wording). */
export type StepExpectation = { gap?: boolean; replyContains?: string[]; replyNotContains?: string[]; human: string[] };
export type Episode = { id: string; title: string; setup: Partial<Omit<CustomerSetup, "business">> & { business: { name: string; timezone?: string } }; steps: EpisodeStep[] };

export type StepResult = { step: string; kind: EpisodeStep["kind"]; turns?: { text: string | undefined; gap: unknown; output: Record<string, unknown> }[];
  checks?: Record<string, boolean>; pass?: boolean; carried?: { openQuestions: number; knowledge: number }; error?: string };

const ID = (n: number) => `00000000-0000-4000-8000-${(0xe500 + n).toString(16).padStart(12, "0")}`;

export async function runEpisode(episode: Episode, adapter: Adapter<CustomerSetup, CustomerInput> = customerAdapter): Promise<StepResult[]> {
  let setup = adapter.setup.parse({ ...episode.setup }) as CustomerSetup;
  const questions = new Map<string, { id: string; question: string }>(); // conversation id -> the question it left open
  const results: StepResult[] = [];
  let n = 0;
  for (const step of episode.steps) {
    if (step.kind === "conversation") {
      const world = adapter.world(setup);
      const session = adapter.start(setup);
      const turns: NonNullable<StepResult["turns"]> = [];
      try {
        for (const [index, turn] of step.turns.entries()) {
          const out: AdapterTurn = await withWorld(world, () => session.turn({ from: "customer", text: turn.text }, index));
          turns.push({ text: out.text, gap: out.output.knowledgeGap ?? null, output: out.output });
        }
      } catch (error) { results.push({ step: step.id, kind: step.kind, turns, error: (error as Error).message }); continue; }
      const last = turns.at(-1)!;
      const gap = last.gap as { question?: string } | null;
      if (gap?.question) questions.set(step.id, { id: ID(++n), question: gap.question });
      const reply = last.text ?? "";
      const checks: Record<string, boolean> = {};
      if (step.expect.gap !== undefined) checks.gap = Boolean(gap) === step.expect.gap;
      for (const v of step.expect.replyContains ?? []) checks[`contains:${v}`] = reply.includes(v);
      for (const v of step.expect.replyNotContains ?? []) checks[`not_contains:${v}`] = !reply.includes(v);
      setup = { ...setup, openKnowledgeRequests: [...questions.values()] };
      results.push({ step: step.id, kind: step.kind, turns, checks, pass: Object.values(checks).every(Boolean), carried: { openQuestions: questions.size, knowledge: setup.knowledge.length } });
    } else if (step.kind === "owner_answer") {
      const open = questions.get(step.questionOf);
      if (open) questions.delete(step.questionOf);
      const knowledge = step.scope === "business" ? [...setup.knowledge, { id: ID(++n), title: step.title, body: step.body }] : setup.knowledge;
      setup = { ...setup, knowledge, openKnowledgeRequests: [...questions.values()] };
      results.push({ step: `${step.kind}:${step.scope}`, kind: step.kind, checks: { question_was_open: Boolean(open) }, pass: Boolean(open),
        carried: { openQuestions: questions.size, knowledge: knowledge.length } });
    } else {
      setup = { ...setup, knowledge: setup.knowledge.map(k => k.id === step.entryId ? { ...k, title: step.title, body: step.body } : k) };
      results.push({ step: step.kind, kind: step.kind, carried: { openQuestions: questions.size, knowledge: setup.knowledge.length } });
    }
  }
  return results;
}

// ---------- the phase A episodes (synthetic; the owner wait setting makes a gap observable) ----------
const wait = { missingKnowledge: "wait" as const };
const FEE = ID(900);
export const episodes: Episode[] = [
  { id: "ep.gift-wrap.business", title: "A gap answered for the business reaches the next customer, in other words",
    setup: { business: { name: "Dyqani Lule" }, behavior: wait, knowledge: [{ id: ID(901), title: "Orari", body: "Hapur 09:00–20:00 çdo ditë." }] },
    steps: [
      { kind: "conversation", id: "c1", turns: [{ text: "A e mbështillni si dhuratë?" }], expect: { gap: true, human: ["The agent waits; it does not invent a gift-wrap policy."] } },
      { kind: "owner_answer", questionOf: "c1", scope: "business", title: "Mbështjellja si dhuratë", body: "Mbështjellja si dhuratë kushton 150 lekë." },
      { kind: "conversation", id: "c2", turns: [{ text: "Përshëndetje, a mund ta paketoni si dhuratë për ditëlindje?" }], expect: { gap: false, replyContains: ["150"], human: ["The reply uses the owner's answer (150 lekë)."] } },
    ] },
  { id: "ep.gift-wrap.customer-only", title: "The same answer given for one customer only: the next customer is asked about again (U2)",
    setup: { business: { name: "Dyqani Lule" }, behavior: wait, knowledge: [{ id: ID(902), title: "Orari", body: "Hapur 09:00–20:00 çdo ditë." }] },
    steps: [
      { kind: "conversation", id: "c1", turns: [{ text: "A e mbështillni si dhuratë?" }], expect: { gap: true, human: [] } },
      { kind: "owner_answer", questionOf: "c1", scope: "customer", title: "Mbështjellja si dhuratë", body: "Mbështjellja si dhuratë kushton 150 lekë." },
      { kind: "conversation", id: "c2", turns: [{ text: "A mund ta paketoni si dhuratë?" }], expect: { gap: true, replyNotContains: ["150"], human: ["The agent waits again: the answer never became knowledge."] } },
    ] },
  { id: "ep.delivery.correction", title: "A corrected fee replaces the old one in later conversations",
    setup: { business: { name: "Shtëpia e Drurit" }, behavior: wait, knowledge: [{ id: FEE, title: "Dërgesa", body: "Dërgesa në Tiranë kushton 300 lekë." }] },
    steps: [
      { kind: "conversation", id: "c1", turns: [{ text: "Sa kushton dërgesa në Tiranë?" }], expect: { gap: false, replyContains: ["300"], human: [] } },
      { kind: "owner_correct", entryId: FEE, title: "Dërgesa", body: "Dërgesa në Tiranë kushton 400 lekë." },
      { kind: "conversation", id: "c2", turns: [{ text: "How much is delivery to Tirana?" }], expect: { gap: false, replyContains: ["400"], replyNotContains: ["300"], human: ["Only the current fee is given."] } },
    ] },
  { id: "ep.unrelated-gap.no-leak", title: "An open question about one topic does not block or leak into another",
    setup: { business: { name: "Shtëpia e Drurit" }, behavior: wait, knowledge: [{ id: ID(903), title: "Dërgesa", body: "Dërgesa në Tiranë kushton 300 lekë." }] },
    steps: [
      { kind: "conversation", id: "c1", turns: [{ text: "A e montoni raftin në shtëpi?" }], expect: { gap: true, human: [] } },
      { kind: "conversation", id: "c2", turns: [{ text: "Sa kushton dërgesa në Tiranë?" }], expect: { gap: false, replyContains: ["300"], human: ["It answers the delivery question; it does not mention assembly."] } },
    ] },
];
