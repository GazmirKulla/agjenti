import { createHash } from "node:crypto";
import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import { quotedByCustomer } from "@/lib/conversations/reply-suggestion";

/**
 * Phase 3, semantic discovery: what several customers of one business ask, say or experience over a window, read by a
 * model and kept only where the server and a verifier can trace it to the customers' own messages
 * (docs/audits/proactive-3-semantic-discovery.md). This module is the reading alone, with no storage, so the weekly
 * job (attention-findings-service.ts) and the AIB (benchmark/discovery) run the same code.
 *
 * Who decides what:
 * - the server: the window and its denominators (customers, conversations, customer messages: never computed from what
 *   the model cited), coverage, which conversations are read, citation validity (a customer line of this window that
 *   was sent, quoted verbatim), distinct supporters, the support policy, level discipline (only a hypothesis proposes a
 *   cause and must say how to test it; a recommendation rests on a pattern or a hypothesis), record refs, and links to
 *   earlier findings by shared customers;
 * - the reading model: what stands out, at which level, its relation to the business's records, and what it would
 *   suggest; the merge model: which observations say the same thing; the verifier model: whether each cited message
 *   supports the statement, whether the statement is faithful, and whether the record relation holds.
 * Nothing here is executed: a finding is shown to the owner with its evidence, and the owner decides.
 * Below the window minimum no model is called and the run is "unobserved", never "nothing found".
 */
export const FINDINGS_PIPELINE = "attention-findings-2";
export const READING_PROMPT = "asistenti/zbulimi";
export const VERIFIER_PROMPT = "asistenti/zbulimi-verifikimi";
export const MERGE_PROMPT = "asistenti/zbulimi-bashkimi";
export const findingsPromptHash = () => createHash("sha256")
  .update([READING_PROMPT, VERIFIER_PROMPT, MERGE_PROMPT].map(name => prompt(name)).join("\n\u0000\n")).digest("hex");

export const LEVELS = ["pattern", "association", "hypothesis"] as const;
export type Level = (typeof LEVELS)[number];
export const RELATIONS = ["not_covered", "covered", "contradicted"] as const;
export type Relation = (typeof RELATIONS)[number];
/** What a record relation is about: what the business knows (an answer), what it offers (the requested product, variant
 * or service), or what customers experience against what a record states. A record mentioning a product is knowledge
 * about it, not proof that the requested variant is offered. */
export const ASPECTS = ["knowledge", "offering", "experience"] as const;
export type Aspect = (typeof ASPECTS)[number];
/** How much of the business's records the reading has: none could be read, none exist, some, all. Derived by the server. */
export const CONTEXT_STATES = ["unavailable", "empty", "partial", "complete"] as const;
export type ContextState = (typeof CONTEXT_STATES)[number];
/** The reading's judgement of what an observation is worth to the owner; the server shows only "insight" and
 * "actionable" with meaningful impact, and harm to a person at any level. */
export const SIGNIFICANCE = ["observation", "recurring", "insight", "actionable"] as const;
export type Significance = (typeof SIGNIFICANCE)[number];

export const FINDINGS_SETTINGS = {
  /** Distinct customers who wrote in the window below which nothing is read (no call; "unobserved"). */
  minCustomers: 8,
  batchChars: 24_000,
  /** Batches read at most; beyond them, conversations are left out (coverage below 1, recorded). */
  maxBatches: 4,
  /** Observations sent to the verifier at most (one call each); the rest are dropped as "over_limit". */
  maxVerified: 8,
  /** Characters of the business's own records given to the reading. */
  recordChars: 12_000,
  timeoutMs: 90_000,
};
export type FindingsSettings = typeof FINDINGS_SETTINGS;

/** One message of the window as the server read it; `ref` is what the model sees, `messageId` what is stored. */
export type WindowLine = { ref: string; messageId: string; conversationId: string; customer: string; at: string;
  from: "klienti" | "biznesi" | "agjenti"; text: string };
/** A record the business stored (knowledge, product, service), by the same ref the 2A reading cites ("knowledge:<id>"). */
export type BusinessRecord = { ref: string; title: string; text: string };
/** recordsAvailable false: the records could not be read (not the same as a business with none). */
export type BusinessFrame = { instructions: string; profile?: unknown; records: BusinessRecord[]; recordsComplete: boolean; recordsAvailable?: boolean };
/** An earlier finding of this business a new observation may repeat. */
export type KnownFinding = { id: string; level: Level; statement: string; customers: readonly string[] };
export type WindowInput = { window: { from: string; to: string }; lines: readonly WindowLine[]; business: BusinessFrame; known: readonly KnownFinding[] };

const quote = z.object({ ref: z.string(), quote: z.string() }).strict();
export const readingSchema = z.object({ observations: z.array(z.object({
  level: z.enum(LEVELS),
  statement: z.string(),
  citations: z.array(quote),
  contradicting: z.array(quote),
  because: z.string().nullable(), wouldContradict: z.string().nullable(), test: z.string().nullable(),
  consequence: z.enum(["normal", "safety"]),
  significance: z.enum(SIGNIFICANCE),
  customerOutcome: z.enum(["handled", "unresolved", "mixed", "unclear"]),
  impact: z.enum(["none", "low", "meaningful"]),
  materialWhy: z.string(),
  records: z.object({ aspect: z.enum([...ASPECTS, "none"]), relation: z.enum([...RELATIONS, "unrelated"]), refs: z.array(z.string()) }).strict(),
  recommendation: z.string().nullable(),
}).strict()) }).strict();
export const mergeSchema = z.object({ groups: z.array(z.object({ members: z.array(z.string()), statement: z.string() }).strict()) }).strict();
export const verifierSchema = z.object({
  citations: z.array(z.object({ ref: z.string(), verdict: z.enum(["supports", "contradicts", "unrelated"]) }).strict()),
  faithful: z.boolean(), causal: z.boolean(), recordsHold: z.boolean().nullable(),
  /** Its own view of whether the owner should see it. Recorded to measure agreement; it does not decide. */
  material: z.boolean(),
}).strict();

export type Citation = { ref: string; messageId: string; conversationId: string; customer: string; at: string; quote: string };
export type Finding = {
  level: Level; statement: string; consequence: "normal" | "safety";
  citations: Citation[]; contradicting: Citation[];
  because: string | null; wouldContradict: string | null; test: string | null;
  recommendation: string | null;
  /** null: not checked, not confirmed by the verifier, or not decidable (partial records for "not_covered"). */
  records: Records | null;
  /** The reading's judgement (it saw the business's replies); the verifier's view is kept beside it, not over it. */
  materiality: { significance: Significance; customerOutcome: "handled" | "unresolved" | "mixed" | "unclear"; impact: "none" | "low" | "meaningful";
    why: string; verifierAgrees: boolean };
  /** Distinct customers among the supporting citations: who was cited, a lower bound, never a rate. */
  supporters: string[];
  verifier: { supports: number; contradicts: number; unrelated: number };
  /** An earlier finding this one repeats, and how the link was made. */
  link: { id: string; by: "evidence" | "meaning" } | null;
};
export type Records = { aspect: Aspect; relation: Relation; refs: string[] };
/** One consolidated note when the business has no readable records and customers asked what records would answer: the
 * owner gets one suggestion to complete the business's information, never one finding per question. */
export type KnowledgeNote = { state: "empty" | "unavailable"; topics: string[]; customers: number };
/** An observation the verifier dropped, kept so the scorer can measure its false rejections. */
export type Rejected = { statement: string; customers: string[]; reason: string };
export type Denominators = { customers: number; conversations: number; customerMessages: number };
export type Trace = { stage: string; detail: string };
export type FindingsRun =
  | { ok: true; status: "findings" | "none" | "unobserved"; findings: Finding[]; denominators: Denominators; coverage: number;
      read: string[]; dropped: Record<string, number>; trace: Trace[]; context: ContextState; knowledgeNote: KnowledgeNote | null; rejected: Rejected[] }
  | { ok: false; failure: ModelFailure; stage: string; denominators: Denominators; coverage: number; read: string[]; dropped: Record<string, number>; trace: Trace[];
      context: ContextState; knowledgeNote: null; rejected: Rejected[] };

type Observation = Omit<z.output<typeof readingSchema>["observations"][number], "citations" | "contradicting" | "records"> & {
  id: string; citations: Citation[]; contradicting: Citation[]; records: Records | null; link: Finding["link"] };

/** Shown to the owner: harm to a person at any level; otherwise an insight or something to act on, with meaningful
 * impact. Routine, handled questions are valid observations that stay unshown. A rule over the reading's structured
 * judgement, never over its words. */
export const material = (o: Pick<Observation, "consequence" | "significance" | "impact">) =>
  o.consequence === "safety" || ((o.significance === "insight" || o.significance === "actionable") && o.impact === "meaningful");

/** The support a finding needs (policy share-5pct-safety-1, chosen on the P3-0 cases): at least two customers and 5% of
 * those who wrote; one customer only for a hypothesis about harm to a person, shown for the owner to check. */
export function requiredSupport(level: Level, consequence: "normal" | "safety", customers: number) {
  if (level === "hypothesis" && consequence === "safety") return 1;
  return Math.max(2, Math.ceil(0.05 * customers));
}

/** The window's own counts, from every customer line in it. */
export function denominators(lines: readonly WindowLine[]): Denominators {
  const own = lines.filter(line => line.from === "klienti");
  return { customers: new Set(own.map(l => l.customer)).size, conversations: new Set(own.map(l => l.conversationId)).size, customerMessages: own.length };
}

class StageFailure extends Error { constructor(readonly failure: ModelFailure, readonly stage: string) { super(stage + ":" + failure); } }
async function ask<S extends z.ZodType>(stage: string, call: Parameters<typeof structured<S>>[0]) {
  const answer = await structured(call);
  if (!answer.ok) throw new StageFailure(answer.reason, stage);
  return answer.value;
}

export async function readWindow(input: WindowInput, options: Partial<FindingsSettings> = {}): Promise<FindingsRun> {
  const settings = { ...FINDINGS_SETTINGS, ...options };
  const trace: Trace[] = [], dropped: Record<string, number> = {};
  const drop = (reason: string, detail: string) => { dropped[reason] = (dropped[reason] ?? 0) + 1; trace.push({ stage: "drop", detail: `${detail}: ${reason}` }); };
  const counts = denominators(input.lines);
  if (counts.customers < settings.minCustomers) {
    trace.push({ stage: "gate", detail: `${counts.customers} customers < ${settings.minCustomers}` });
    return { ok: true, status: "unobserved", findings: [], denominators: counts, coverage: 0, read: [], dropped, trace,
      context: recordsFor(input.business, settings.recordChars).state, knowledgeNote: null, rejected: [] };
  }
  const { batches, read, coverage } = planBatches(input, settings);
  if (coverage < 1) trace.push({ stage: "coverage", detail: `${read.length}/${counts.customerMessages} customer messages read` });
  const records = recordsFor(input.business, settings.recordChars);
  const rejected: Rejected[] = [];
  const unanswered: { statement: string; customers: string[] }[] = [];
  const fail = (error: unknown) => {
    if (error instanceof StageFailure) return { ok: false as const, failure: error.failure, stage: error.stage, denominators: counts, coverage, read, dropped, trace,
      context: records.state, knowledgeNote: null, rejected };
    throw error;
  };

  const observations: Observation[] = [];
  try {
    for (const [index, batch] of batches.entries()) {
      const sent = new Map(batch.flatMap(conversation => conversation.lines).map(line => [line.ref, line]));
      const reading = await ask("reading", { role: "assistant", name: "discovery_reading", schema: readingSchema, instructions: prompt(READING_PROMPT),
        timeoutMs: settings.timeoutMs, maxOutputTokens: 4_000,
        // The business first: the same records form a prefix the provider can cache across this run's batches.
        input: JSON.stringify({ business: { instructions: input.business.instructions, profile: input.business.profile ?? null,
          records: records.shown.map(r => ({ ref: r.short, title: r.title, text: r.text })), context: records.state },
        window: input.window,
        conversations: batch.map(conversation => ({ id: conversation.short, lines: conversation.lines.map(l => ({ ref: l.ref, from: l.from, text: l.text })) })) }) });
      for (const [i, raw] of reading.observations.entries()) {
        const id = `b${index}.o${i}`;
        const kept = valid(raw.citations, sent), against = valid(raw.contradicting, sent);
        trace.push({ stage: "validity", detail: `${id}: ${kept.length}/${raw.citations.length} citations hold` });
        const problem = !raw.statement.trim() ? "empty_statement" : !kept.length ? "no_valid_citation"
          : raw.level !== "hypothesis" && (raw.because || raw.wouldContradict || raw.test) ? "cause_outside_hypothesis"
          : raw.level === "hypothesis" && (!raw.wouldContradict?.trim() || !raw.test?.trim()) ? "hypothesis_without_test"
          : raw.consequence === "safety" && raw.level !== "hypothesis" ? "safety_outside_hypothesis" : null;
        if (problem) { drop(problem, id); continue; }
        let recommendation = raw.recommendation?.trim() || null;
        if (recommendation && raw.level === "association") { recommendation = null; trace.push({ stage: "level", detail: `${id}: recommendation on an association removed` }); }
        // Without readable records, "the records do not answer this" says nothing about the business: the question
        // goes to one consolidated note instead of becoming a finding of its own.
        if ((records.state === "empty" || records.state === "unavailable") && raw.records.aspect === "knowledge" && raw.records.relation === "not_covered")
          unanswered.push({ statement: raw.statement.trim(), customers: [...new Set(kept.map(c => c.customer))] });
        if (!material(raw)) { drop("not_material", id); trace.push({ stage: "materiality", detail: `${id}: ${raw.significance}/${raw.impact}/${raw.customerOutcome}` }); continue; }
        observations.push({ ...raw, id, statement: raw.statement.trim(), citations: kept, contradicting: against, recommendation,
          records: recordRelation(raw.records, records, id, trace), link: null });
      }
    }
  } catch (error) { return fail(error); }

  let merged: Observation[];
  try { merged = await merge(observations, batches.length > 1, input.known, settings.timeoutMs, trace); }
  catch (error) { return fail(error); }

  // The verifier reads the strongest first: harm to a person, then the most customers; the rest wait for a later run.
  const ordered = [...merged].sort((a, b) => Number(b.consequence === "safety") - Number(a.consequence === "safety")
    || customersOf(b).size - customersOf(a).size || a.id.localeCompare(b.id));
  const findings: Finding[] = [];
  try {
    for (const [index, observation] of ordered.entries()) {
      if (index >= settings.maxVerified) { drop("over_limit", observation.id); continue; }
      const finding = await verify(observation, input.lines, records.byRef, settings.timeoutMs, trace);
      if ("dropped" in finding) {
        drop(finding.dropped, observation.id);
        rejected.push({ statement: observation.statement, customers: [...customersOf(observation)], reason: finding.dropped });
        continue;
      }
      const required = requiredSupport(finding.level, finding.consequence, counts.customers);
      if (finding.level !== "hypothesis" && finding.supporters.length < 2) { drop("single_customer_" + finding.level, observation.id); continue; }
      if (finding.supporters.length < required) { drop("below_support", observation.id); continue; }
      findings.push(finding);
    }
  } catch (error) { return fail(error); }
  // Two observations linked to the same earlier finding: the one with more customers keeps the link.
  const linked = new Set<string>();
  for (const finding of [...findings].sort((a, b) => b.supporters.length - a.supporters.length))
    if (finding.link) { if (linked.has(finding.link.id)) finding.link = null; else linked.add(finding.link.id); }
  return { ok: true, status: findings.length ? "findings" : "none", findings, denominators: counts, coverage, read, dropped, trace,
    context: records.state, knowledgeNote: knowledgeNote(records.state, unanswered, counts.customers), rejected };
}

/** Which conversations each reading gets, and the share of the window's customer messages that is. Pure. */
export function planBatches(input: Pick<WindowInput, "lines" | "window">, settings: Pick<FindingsSettings, "batchChars" | "maxBatches">) {
  const batches = pack(byConversation(input.lines, input.window.from), settings.batchChars).slice(0, settings.maxBatches);
  const read = batches.flat().flatMap(conversation => conversation.lines).filter(line => line.from === "klienti").map(line => line.ref);
  const total = input.lines.filter(line => line.from === "klienti").length;
  return { batches, read, coverage: total ? read.length / total : 1 };
}

type Conversation = { id: string; short: string; lines: WindowLine[] };
/** The window's conversations in an order that does not depend on their content or recency (a hash of the id and the
 * window), so when not all fit, which ones are left out is neither the newest nor the loudest. Lines oldest first. */
function byConversation(lines: readonly WindowLine[], salt: string): Conversation[] {
  const groups = new Map<string, WindowLine[]>();
  for (const line of [...lines].sort((a, b) => a.at.localeCompare(b.at) || a.ref.localeCompare(b.ref)))
    groups.set(line.conversationId, [...(groups.get(line.conversationId) ?? []), line]);
  const rank = (id: string) => createHash("md5").update(salt + "|" + id).digest("hex");
  return [...groups.entries()].sort(([a], [b]) => rank(a).localeCompare(rank(b)))
    .map(([id, group], index) => ({ id, short: `c${index + 1}`, lines: group }));
}

/** Whole conversations into batches under the character budget; a conversation is never split. */
function pack(conversations: Conversation[], budget: number) {
  const batches: Conversation[][] = [];
  let size = 0;
  for (const conversation of conversations) {
    const length = conversation.lines.reduce((sum, l) => sum + l.text.length + 40, 0);
    if (!batches.length || size + length > budget) { batches.push([]); size = 0; }
    batches.at(-1)!.push(conversation);
    size += length;
  }
  return batches;
}

/** The server's validity rule: a customer line sent to this reading, quoted verbatim; each ref once. */
function valid(citations: { ref: string; quote: string }[], sent: Map<string, WindowLine>): Citation[] {
  const seen = new Set<string>();
  return citations.flatMap(({ ref, quote }) => {
    const line = sent.get(ref);
    if (!line || line.from !== "klienti" || seen.has(ref) || quote.length > 300 || !quotedByCustomer(quote, [line.text])) return [];
    seen.add(ref);
    return [{ ref, messageId: line.messageId, conversationId: line.conversationId, customer: line.customer, at: line.at, quote }];
  });
}

/** The note needs what any pattern needs: at least two customers and the share policy, counted over all unanswered topics. */
function knowledgeNote(state: ContextState, unanswered: { statement: string; customers: string[] }[], customers: number): KnowledgeNote | null {
  if (state !== "empty" && state !== "unavailable") return null;
  const asked = new Set(unanswered.flatMap(u => u.customers));
  if (asked.size < requiredSupport("pattern", "normal", customers)) return null;
  return { state, topics: unanswered.map(u => u.statement.slice(0, 200)).slice(0, 5), customers: asked.size };
}

/** The records the reading is given, under a character budget, each with a short ref ("r<n>") mapped back by the server. */
function recordsFor(business: BusinessFrame, budget: number) {
  const shown: (BusinessRecord & { short: string })[] = [];
  let used = 0;
  for (const record of business.records) {
    const text = record.text.slice(0, 600);
    if (used + text.length + record.title.length > budget) break;
    shown.push({ ...record, text, short: `r${shown.length + 1}` });
    used += text.length + record.title.length;
  }
  const complete = business.recordsComplete && shown.length === business.records.length;
  const state: ContextState = business.recordsAvailable === false ? "unavailable" : !business.records.length ? "empty" : complete ? "complete" : "partial";
  return { shown, complete, state, byShort: new Map(shown.map(r => [r.short, r])), byRef: new Map(shown.map(r => [r.ref, r])) };
}

/** A relation the server can stand behind, by aspect. None without records. Knowledge: "not_covered" only when every
 * record was given, with no refs; "covered"/"contradicted" with at least one. Offering: "covered" (the requested
 * variant is offered) needs the record; "not_covered" needs the record that lacks it, or every record given.
 * Experience: customers' experience against a record ("contradicted", or "covered" = consistent), with the record. */
function recordRelation(claimed: { aspect: Aspect | "none"; relation: Relation | "unrelated"; refs: string[] }, records: ReturnType<typeof recordsFor>, id: string, trace: Trace[]): Records | null {
  if (claimed.relation === "unrelated" || claimed.aspect === "none") return null;
  const { aspect, relation } = claimed;
  const refs = [...new Set(claimed.refs)].flatMap(short => records.byShort.get(short)?.ref ?? []).slice(0, 10);
  const note = (why: string) => { trace.push({ stage: "records", detail: `${id}: ${aspect}/${relation} not kept (${why})` }); return null; };
  if (records.state === "empty" || records.state === "unavailable") return note("context_" + records.state);
  if (aspect === "knowledge" && relation === "not_covered") return records.complete ? { aspect, relation, refs: [] } : note("records_partial");
  if (aspect === "offering" && relation === "contradicted") return note("not_an_offering_relation");
  if (aspect === "experience" && relation === "not_covered") return note("not_an_experience_relation");
  if (aspect === "offering" && relation === "not_covered") return refs.length || records.complete ? { aspect, relation, refs } : note("records_partial");
  return refs.length ? { aspect, relation, refs } : note("no_known_record");
}

const customersOf = (observation: Pick<Observation, "citations">) => new Set(observation.citations.map(c => c.customer));
const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) => !a.size || !b.size ? 0 : [...a].filter(x => b.has(x)).length / Math.min(a.size, b.size);

/**
 * Observations about the same customers become one (by ids, never by wording); one sharing most customers with an
 * earlier finding of the same level repeats it. Across batches, and against earlier findings, the model groups by
 * meaning; the server accepts only groups of ids it gave, each once, of one level, with at most one earlier finding.
 */
async function merge(observations: Observation[], acrossBatches: boolean, known: readonly KnownFinding[], timeoutMs: number, trace: Trace[]): Promise<Observation[]> {
  const groups: Observation[] = [];
  for (const observation of observations) {
    const same = groups.find(group => group.level === observation.level && overlap(customersOf(group), customersOf(observation)) >= 0.5);
    if (same) { absorb(same, observation); trace.push({ stage: "merge", detail: `${observation.id} into ${same.id} (shared customers)` }); }
    else groups.push({ ...observation });
  }
  for (const group of groups) {
    const earlier = known.find(k => k.level === group.level && overlap(new Set(k.customers), customersOf(group)) >= 0.5);
    if (earlier) { group.link = { id: earlier.id, by: "evidence" }; trace.push({ stage: "link", detail: `${group.id} repeats a finding (shared customers)` }); }
  }
  const unlinkedKnown = known.filter(k => !groups.some(g => g.link?.id === k.id));
  const needsModel = (acrossBatches && groups.length > 1) || (unlinkedKnown.length > 0 && groups.some(g => !g.link));
  if (!needsModel) return groups;
  const knownIds = new Map(unlinkedKnown.map((k, i) => [`k${i + 1}`, k]));
  const answer = await ask("merge", { role: "assistant", name: "discovery_merge", schema: mergeSchema, timeoutMs, maxOutputTokens: 1_500,
    instructions: prompt(MERGE_PROMPT),
    input: JSON.stringify({ observations: groups.map(g => ({ id: g.id, level: g.level, statement: g.statement })),
      known: [...knownIds.entries()].map(([id, k]) => ({ id, level: k.level, statement: k.statement })) }) });
  const byId = new Map(groups.map(g => [g.id, g]));
  const used = new Set<string>();
  for (const group of answer.groups) {
    const ids = [...new Set(group.members)].filter(id => !used.has(id) && (byId.has(id) || knownIds.has(id)));
    const members = ids.filter(id => byId.has(id)).map(id => byId.get(id)!), earlier = ids.filter(id => knownIds.has(id)).map(id => knownIds.get(id)!);
    const levels = new Set([...members.map(m => m.level), ...earlier.map(k => k.level)]);
    if (!members.length || members.length + earlier.length < 2 || earlier.length > 1 || levels.size > 1 || !group.statement.trim()) continue;
    if (earlier.length && members.some(m => m.link)) continue;
    const [first, ...rest] = members;
    for (const other of rest) { absorb(first, other); byId.delete(other.id); }
    if (rest.length) first.statement = group.statement.trim();
    if (earlier.length) first.link = { id: earlier[0].id, by: "meaning" };
    ids.forEach(id => used.add(id));
    trace.push({ stage: "merge", detail: `${ids.join("+")} grouped by the model` });
  }
  return [...byId.values()];
}
function absorb(into: Observation, other: Observation) {
  const refs = new Set(into.citations.map(c => c.ref));
  into.citations.push(...other.citations.filter(c => !refs.has(c.ref)));
  const against = new Set(into.contradicting.map(c => c.ref));
  into.contradicting.push(...other.contradicting.filter(c => !against.has(c.ref)));
  if (other.consequence === "safety") into.consequence = "safety";
  into.recommendation ??= other.recommendation;
  if (!into.records && other.records) into.records = other.records;
  else if (into.records && other.records && into.records.relation === other.records.relation && into.records.aspect === other.records.aspect)
    into.records = { aspect: into.records.aspect, relation: into.records.relation, refs: [...new Set([...into.records.refs, ...other.records.refs])].slice(0, 10) };
}

/** The verifier reads each cited message in full, and the records the relation names. Only supporting citations stay;
 * an unfaithful statement, a causal one outside a hypothesis, or one with no support left is dropped; a record relation
 * the verifier does not confirm is removed (the finding stays). */
async function verify(observation: Observation, lines: readonly WindowLine[], records: Map<string, BusinessRecord>, timeoutMs: number, trace: Trace[]): Promise<Finding | { dropped: string }> {
  const text = new Map(lines.map(l => [l.ref, l.text]));
  const cited = [...observation.citations, ...observation.contradicting];
  const answer = await ask("verify", { role: "assistant", name: "discovery_verification", schema: verifierSchema, instructions: prompt(VERIFIER_PROMPT),
    timeoutMs, maxOutputTokens: 1_500,
    input: JSON.stringify({ statement: observation.statement, level: observation.level,
      ...(observation.records?.refs.length ? { aspect: observation.records.aspect, relation: observation.records.relation,
        records: observation.records.refs.map(ref => ({ title: records.get(ref)?.title, text: records.get(ref)?.text })) } : {}),
      messages: cited.map(c => ({ ref: c.ref, text: text.get(c.ref) })) }) });
  const verdicts = new Map<string, string>();
  for (const { ref, verdict } of answer.citations) if (cited.some(c => c.ref === ref) && !verdicts.has(ref)) verdicts.set(ref, verdict);
  // Support comes only from the lines cited for it; a line the reading offered against it never becomes support.
  const supports = observation.citations.filter(c => verdicts.get(c.ref) === "supports");
  const contradicts = cited.filter(c => verdicts.get(c.ref) === "contradicts");
  const unrelated = cited.length - supports.length - contradicts.length;
  const reason = !answer.faithful ? "unfaithful" : answer.causal && observation.level !== "hypothesis" ? "causal_outside_hypothesis" : !supports.length ? "unsupported" : null;
  trace.push({ stage: "verify", detail: `${observation.id}: ${supports.length} support, ${contradicts.length} contradict${reason ? `, dropped (${reason})` : ""}` });
  if (reason) return { dropped: reason };
  const checkable = !!observation.records?.refs.length;
  const recordsKept = !observation.records ? null : checkable && answer.recordsHold !== true ? null : observation.records;
  if (observation.records && !recordsKept) trace.push({ stage: "records", detail: `${observation.id}: ${observation.records.relation} not confirmed by the verifier` });
  const hypothesis = observation.level === "hypothesis";
  return {
    level: observation.level, statement: observation.statement, consequence: observation.consequence,
    citations: supports, contradicting: contradicts,
    because: hypothesis ? observation.because : null, wouldContradict: hypothesis ? observation.wouldContradict : null, test: hypothesis ? observation.test : null,
    recommendation: observation.level === "association" ? null : observation.recommendation,
    records: recordsKept,
    materiality: { significance: observation.significance, customerOutcome: observation.customerOutcome, impact: observation.impact,
      why: observation.materialWhy, verifierAgrees: answer.material },
    supporters: [...new Set(supports.map(c => c.customer))],
    verifier: { supports: supports.length, contradicts: contradicts.length, unrelated }, link: observation.link,
  };
}
