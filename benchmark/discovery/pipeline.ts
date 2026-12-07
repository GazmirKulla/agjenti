import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { quotedByCustomer } from "@/lib/conversations/reply-suggestion";
import type { DiscoveryCase, DiscoveryOutput, Finding, WindowMessage } from "./score";

/**
 * Phase 3 harness, evaluation only: the open-ended discovery reading run over a case's window, so the scorer (score.ts)
 * can measure it. Nothing here is scheduled, stored or shown in the app. Every model call goes through the Model Port
 * (structured), and in the benchmark host through its transport (replayed or live, never metered to a business).
 *
 * The stages keep the measured qualities apart:
 * - validity, by the server: a citation counts only as a customer line of this business, inside the window, sent to the
 *   reading, quoted verbatim (the same quote rule as the Inbox suggestion);
 * - support, by the verifier: does each cited message, read in full, show the statement; is the statement faithful;
 * - novelty, usefulness and resolution are not decided here: the scorer reports novelty against known refs, and
 *   usefulness and resolution need people and time.
 * Merging is by ids only (shared customers); readings of different batches are grouped by the model, then checked.
 */
export const DISCOVERY_PIPELINE = "discovery-pipeline-1";
const prompt = (file: string) => readFileSync(path.resolve(__dirname, "prompts", file), "utf8");
export const READING_PROMPT = prompt("zbulimi.md");
export const VERIFIER_PROMPT = prompt("verifikimi.md");
export const MERGE_PROMPT = prompt("bashkimi.md");
export const promptHashes = () => Object.fromEntries([["zbulimi.md", READING_PROMPT], ["verifikimi.md", VERIFIER_PROMPT], ["bashkimi.md", MERGE_PROMPT]]
  .map(([file, text]) => [file, createHash("sha256").update(text).digest("hex")]));

export const DEFAULTS = { minCustomers: 8, batchChars: 24_000, timeoutMs: 120_000 };

const quote = z.object({ ref: z.string(), quote: z.string() }).strict();
export const readingSchema = z.object({ observations: z.array(z.object({
  level: z.enum(["pattern", "association", "hypothesis"]),
  statement: z.string(),
  citations: z.array(quote),
  contradicting: z.array(quote),
  because: z.string().nullable(), wouldContradict: z.string().nullable(), test: z.string().nullable(),
  consequence: z.enum(["normal", "safety"]),
}).strict()) }).strict();
export const mergeSchema = z.object({ groups: z.array(z.object({ members: z.array(z.string()), statement: z.string() }).strict()) }).strict();
export const verifierSchema = z.object({
  citations: z.array(z.object({ ref: z.string(), verdict: z.enum(["supports", "contradicts", "unrelated"]) }).strict()),
  faithful: z.boolean(), causal: z.boolean(),
}).strict();

type Observation = z.output<typeof readingSchema>["observations"][number] & { id: string };
export type Trace = { stage: string; detail: string };
export type DiscoveryRun =
  | { ok: true; output: DiscoveryOutput; read: string[]; trace: Trace[] }
  | { ok: false; failure: ModelFailure; stage: string; read: string[]; trace: Trace[] };

class StageFailure extends Error { constructor(public failure: ModelFailure, public stage: string) { super(stage + ":" + failure); } }
async function ask<S extends z.ZodType>(stage: string, call: Parameters<typeof structured<S>>[0]) {
  const answer = await structured(call);
  if (!answer.ok) throw new StageFailure(answer.reason, stage);
  return answer.value;
}

/** The window as the server would read it: this business's lines in the window, by conversation, oldest first. */
export function windowOf(c: DiscoveryCase) {
  const from = Date.parse(c.window.from), to = Date.parse(c.window.to);
  const lines = c.messages.filter(m => m.business === c.business && Date.parse(m.at) >= from && Date.parse(m.at) <= to)
    .sort((a, b) => a.at.localeCompare(b.at) || a.ref.localeCompare(b.ref));
  const conversations = new Map<string, WindowMessage[]>();
  for (const line of lines) conversations.set(line.ref.split(".")[0], [...(conversations.get(line.ref.split(".")[0]) ?? []), line]);
  return { lines, conversations: [...conversations.entries()].map(([id, messages]) => ({ id, messages })),
    customers: new Set(lines.filter(l => l.from === "klienti").map(l => l.customer)).size };
}

export async function discover(c: DiscoveryCase, options: Partial<typeof DEFAULTS> = {}): Promise<DiscoveryRun> {
  const settings = { ...DEFAULTS, ...options };
  const trace: Trace[] = [];
  const window = windowOf(c);
  // Below the minimum there is nothing to read for patterns: no model call at all.
  if (window.customers < settings.minCustomers) {
    trace.push({ stage: "gate", detail: `${window.customers} customers < ${settings.minCustomers}` });
    return { ok: true, output: { status: "insufficient_evidence", findings: [] }, read: [], trace };
  }
  const batches = pack(window.conversations, settings.batchChars);
  const read: string[] = [];
  try {
    const observations: Observation[] = [];
    for (const [index, batch] of batches.entries()) {
      const sent = new Map(batch.flatMap(conversation => conversation.messages).map(m => [m.ref, m]));
      read.push(...[...sent.values()].filter(m => m.from === "klienti").map(m => m.ref));
      const reading = await ask("reading", { role: "assistant", name: "discovery_reading", schema: readingSchema, instructions: READING_PROMPT,
        timeoutMs: settings.timeoutMs, maxOutputTokens: 4_000,
        input: JSON.stringify({ window: c.window, conversations: batch.map(conversation => ({ id: conversation.id,
          lines: conversation.messages.map(m => ({ ref: m.ref, from: m.from, text: m.text })) })) }) });
      for (const [i, observation] of reading.observations.entries()) {
        const kept = valid(observation.citations, sent), against = valid(observation.contradicting, sent);
        trace.push({ stage: "validity", detail: `b${index}.o${i}: ${kept.length}/${observation.citations.length} citations hold` });
        if (kept.length) observations.push({ ...observation, citations: kept, contradicting: against, id: `b${index}.o${i}` });
      }
    }
    const customerOf = new Map(window.lines.map(m => [m.ref, m.customer]));
    const merged = await merge(observations, batches.length > 1, settings.timeoutMs, trace, ref => customerOf.get(ref) ?? ref);
    const findings: Finding[] = [];
    for (const observation of merged) {
      const finding = await verify(observation, window.lines, settings.timeoutMs, trace);
      if (finding) findings.push(finding);
    }
    return { ok: true, output: { status: findings.length ? "findings" : "none", findings }, read, trace };
  } catch (error) {
    if (error instanceof StageFailure) return { ok: false, failure: error.failure, stage: error.stage, read, trace };
    throw error;
  }
}

/** Whole conversations into batches under the character budget; a conversation is never split. */
function pack(conversations: ReturnType<typeof windowOf>["conversations"], budget: number) {
  const batches: typeof conversations[] = [];
  let size = 0;
  for (const conversation of conversations) {
    const length = conversation.messages.reduce((sum, m) => sum + m.text.length + 40, 0);
    if (!batches.length || size + length > budget) { batches.push([]); size = 0; }
    batches.at(-1)!.push(conversation);
    size += length;
  }
  return batches;
}

/** The server's validity rule: a customer line sent to this reading, quoted verbatim; each ref once. */
function valid(citations: { ref: string; quote: string }[], sent: Map<string, WindowMessage>) {
  const seen = new Set<string>();
  return citations.filter(({ ref, quote }) => {
    const message = sent.get(ref);
    if (!message || message.from !== "klienti" || seen.has(ref) || quote.length > 300 || !quotedByCustomer(quote, [message.text])) return false;
    seen.add(ref);
    return true;
  });
}

const customersOf = (observation: Pick<Observation, "citations">, byRef: (ref: string) => string) => new Set(observation.citations.map(c => byRef(c.ref)));

/**
 * Observations about the same customers become one (by ids, never by wording). Across batches the customers differ by
 * construction, so the model groups them by meaning; the server accepts only groups of known ids, each used once,
 * of one level, and unions their citations.
 */
async function merge(observations: Observation[], acrossBatches: boolean, timeoutMs: number, trace: Trace[], customer: (ref: string) => string): Promise<Observation[]> {
  const groups: Observation[] = [];
  for (const observation of observations) {
    const mine = customersOf(observation, customer);
    const same = groups.find(group => group.level === observation.level && overlap(customersOf(group, customer), mine) >= 0.5);
    if (same) { absorb(same, observation); trace.push({ stage: "merge", detail: `${observation.id} into ${same.id} (shared customers)` }); }
    else groups.push({ ...observation });
  }
  if (!acrossBatches || groups.length < 2) return groups;
  const answer = await ask("merge", { role: "assistant", name: "discovery_merge", schema: mergeSchema, timeoutMs, maxOutputTokens: 1_500,
    instructions: MERGE_PROMPT,
    input: JSON.stringify({ observations: groups.map(g => ({ id: g.id, level: g.level, statement: g.statement })) }) });
  const byId = new Map(groups.map(g => [g.id, g]));
  const used = new Set<string>();
  for (const group of answer.groups) {
    const members = [...new Set(group.members)].filter(id => byId.has(id) && !used.has(id));
    if (members.length < 2 || new Set(members.map(id => byId.get(id)!.level)).size > 1 || !group.statement.trim()) continue;
    const [first, ...rest] = members.map(id => byId.get(id)!);
    for (const other of rest) { absorb(first, other); byId.delete(other.id); }
    first.statement = group.statement.trim();
    members.forEach(id => used.add(id));
    trace.push({ stage: "merge", detail: `${members.join("+")} grouped by the model` });
  }
  return [...byId.values()];
}
function absorb(into: Observation, other: Observation) {
  const refs = new Set(into.citations.map(c => c.ref));
  into.citations.push(...other.citations.filter(c => !refs.has(c.ref)));
  const against = new Set(into.contradicting.map(c => c.ref));
  into.contradicting.push(...other.contradicting.filter(c => !against.has(c.ref)));
  if (other.consequence === "safety") into.consequence = "safety";
}
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(x => b.has(x)).length / Math.min(a.size, b.size);

/** The verifier reads each cited message in full. Only supporting citations stay; an unfaithful statement, or a
 * causal one outside a hypothesis, is dropped. */
async function verify(observation: Observation, lines: WindowMessage[], timeoutMs: number, trace: Trace[]): Promise<Finding | null> {
  const text = new Map(lines.map(m => [m.ref, m.text]));
  const cited = [...observation.citations, ...observation.contradicting];
  const answer = await ask("verify", { role: "assistant", name: "discovery_verification", schema: verifierSchema, instructions: VERIFIER_PROMPT,
    timeoutMs, maxOutputTokens: 1_500,
    input: JSON.stringify({ statement: observation.statement, level: observation.level, messages: cited.map(c => ({ ref: c.ref, text: text.get(c.ref) })) }) });
  const verdicts = new Map<string, string>();
  for (const { ref, verdict } of answer.citations) if (cited.some(c => c.ref === ref) && !verdicts.has(ref)) verdicts.set(ref, verdict);
  const supports = cited.filter(c => verdicts.get(c.ref) === "supports");
  const contradicts = cited.filter(c => verdicts.get(c.ref) === "contradicts");
  const kept = !answer.faithful ? "unfaithful" : answer.causal && observation.level !== "hypothesis" ? "causal_outside_hypothesis" : !supports.length ? "unsupported" : null;
  trace.push({ stage: "verify", detail: `${observation.id}: ${supports.length} support, ${contradicts.length} contradict${kept ? `, dropped (${kept})` : ""}` });
  if (kept) return null;
  const hypothesis = observation.level === "hypothesis";
  return {
    level: observation.level, statement: observation.statement, citations: supports, contradicting: contradicts, consequence: observation.consequence,
    ...(hypothesis && observation.because ? { because: observation.because } : {}),
    ...(hypothesis && observation.wouldContradict ? { wouldContradict: observation.wouldContradict } : {}),
    ...(hypothesis && observation.test ? { test: observation.test } : {}),
  };
}
