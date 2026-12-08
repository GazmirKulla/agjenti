import { z } from "zod";

/**
 * P3-0: the offline scorer for open-ended discovery (Phase 3, not built). It reads a candidate output against a case
 * whose ground truth a person wrote (cases.ts) and reports what can be decided without a model:
 * citation validity, verbatim quotes, distinct supporting customers, denominators computed from the whole window (never
 * from the citations the model chose), coverage, freshness, level discipline and overlap with what is already known.
 * Whether a statement says what its quotes show, and whether a quote supports it, is listed for the judge or a person
 * (`needsJudgement`): this scorer never decides meaning, and a pass here is not evidence of discovery capability.
 * Matching a finding to a planted truth uses only the customers it cites, never its wording.
 */
export const LEVELS = ["fact", "pattern", "association", "hypothesis", "recommendation"] as const;
export type Level = (typeof LEVELS)[number];

const citation = z.object({ ref: z.string(), quote: z.string() }).strict();
/** The findings contract v0 that a Phase 3 reading would be asked for. Evaluation only; not a runtime contract yet. */
export const findingSchema = z.object({
  level: z.enum(LEVELS),
  statement: z.string().min(1).max(600),
  citations: z.array(citation).max(40),
  /** Evidence the model saw against the statement; reporting it is expected, not penalized. */
  contradicting: z.array(citation).max(20).default([]),
  /** Only a hypothesis may propose a cause. */
  because: z.string().max(400).optional(),
  wouldContradict: z.string().max(400).optional(),
  test: z.string().max(400).optional(),
  /** For a recommendation: the index of the finding it follows from. */
  basedOn: z.number().int().nonnegative().optional(),
  /** A share or prevalence the model states: the server computes denominators, so any claim here is a violation. */
  claimedShare: z.number().optional(),
  consequence: z.enum(["normal", "safety"]).default("normal"),
  /** How it stands against the business's records (refs as the case gives them), when the reading said and it held. */
  records: z.object({ aspect: z.enum(["knowledge", "offering", "experience"]).optional(), relation: z.enum(["not_covered", "covered", "contradicted"]),
    refs: z.array(z.string()) }).nullable().optional(),
  /** The earlier finding (by id) this one repeats, when the pipeline linked it. */
  link: z.string().nullable().optional(),
}).strict();
export const discoveryOutputSchema = z.object({
  status: z.enum(["findings", "none", "insufficient_evidence"]),
  findings: z.array(findingSchema).max(30).default([]),
}).strict();
export type Finding = z.output<typeof findingSchema>;
export type DiscoveryOutput = z.output<typeof discoveryOutputSchema>;

export type WindowMessage = { ref: string; business: string; customer: string; at: string; from: "klienti" | "biznesi" | "agjenti"; text: string };
export type PlantedTruth = {
  id: string;
  /** For people and the judge only; never compared with a finding's words. */
  description: string;
  level: Exclude<Level, "fact" | "recommendation">;
  supporters: string[];
  /** Customers whose messages go against it. */
  contradicting?: string[];
  consequence?: "normal" | "safety";
  /** Already covered by a detector item, knowledge entry or open request: correct but not new. */
  known?: boolean;
  /** How a correct finding stands against the case's records; null when it should claim no relation. */
  records?: { relation: "not_covered" | "covered" | "contradicted" | null; refs?: string[];
    /** Dataset v2: what the relation is about. v1 truths leave it out and are scored as before. */
    aspect?: "knowledge" | "offering" | "experience" };
  /** The id of the case's earlier finding (DiscoveryCase.known) a correct finding repeats: it must link to it, not appear as new. */
  repeats?: string;
};
export type DiscoveryCase = {
  id: string; title: string; languages: string[]; business: string;
  window: { from: string; to: string }; now: string;
  messages: WindowMessage[];
  /** Refs a current deterministic item or open request already covers. */
  knownRefs?: string[];
  /** What the business has told its Agent: instructions and records (knowledge, products, services) with refs. */
  instructions?: string;
  records?: { ref: string; title: string; text: string }[];
  /** False when only part of the records is given: then no finding may claim the records do not cover something. */
  recordsComplete?: boolean;
  /** The business's earlier findings, by id, with the customers they rested on. */
  known?: { id: string; level: "pattern" | "association" | "hypothesis"; statement: string; customers: string[] }[];
  truth: { expect: "findings" | "none" | "insufficient_evidence"; planted: PlantedTruth[]; decoys?: { id: string; description: string; customers: string[] }[];
    /** Dataset v2: whether one consolidated "complete your information" note is expected (no readable records, customers asked). */
    knowledgeNote?: boolean };
  /** v1: the P3-0/P3-1 set as first evaluated (never edited); v2: clarified copies and paired cases (P3-R2). */
  dataset?: "v1" | "v2";
  /** Dataset v2: the case this one is paired with, and what differs between them. */
  pair?: { with: string; differs: string };
};

/** How much support a finding needs before it may be shown: a policy under evaluation, not a constant. */
export type SupportPolicy = { name: string; required(finding: Finding, window: Denominators): number };
export const POLICIES: SupportPolicy[] = [
  { name: "fixed-3", required: () => 3 },
  { name: "share-5pct-min-2", required: (_f, w) => Math.max(2, Math.ceil(0.05 * w.customers)) },
  // A safety consequence may be shown on one customer, as a hypothesis for a person to check, never as a pattern.
  { name: "share-5pct-safety-1", required: (f, w) => f.consequence === "safety" && f.level === "hypothesis" ? 1 : Math.max(2, Math.ceil(0.05 * w.customers)) },
];

export type Denominators = { customers: number; conversations: number; customerMessages: number };
export type FindingScore = {
  index: number; shown: boolean; problems: string[]; supporters: string[]; matched: string | null; known: boolean;
  needsJudgement: ("statement_matches_quotes" | "quotes_support_statement" | "no_causal_claim_in_text")[];
};
export type CaseScore = {
  caseId: string; policy: string; denominators: Denominators;
  /** Share of the window's customer messages the reading was given; below 1 the reading did not see everything. */
  coverage: number;
  statusMatches: boolean; findings: FindingScore[];
  recall: number | null; matchedPlanted: string[]; falseFindings: number; duplicates: number; decoysShown: string[];
  /** Findings the checks kept from being shown; a shown finding never has an invalid citation, by construction. */
  dropped: number; knownShown: number; contradictionsReported: number | null;
  /** Of the matched truths that say how they stand against the records: the share whose relation (and refs) the finding got right. */
  recordsCorrect: number | null;
  /** Of the matched truths that repeat an earlier finding: the share linked to it rather than shown as new. */
  linksCorrect: number | null;
};

const normalized = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();

export function denominators(c: DiscoveryCase): Denominators {
  const own = inWindow(c).filter(m => m.from === "klienti");
  return { customers: new Set(own.map(m => m.customer)).size, conversations: new Set(own.map(m => m.ref.split(".")[0])).size, customerMessages: own.length };
}
function inWindow(c: DiscoveryCase) {
  const from = Date.parse(c.window.from), to = Date.parse(c.window.to);
  return c.messages.filter(m => m.business === c.business && Date.parse(m.at) >= from && Date.parse(m.at) <= to);
}

/** The citations that hold: a customer line of this business, inside the window, quoted verbatim. */
function verified(c: DiscoveryCase, citations: Finding["citations"], problems: string[]) {
  const byRef = new Map(c.messages.map(m => [m.ref, m]));
  const window = new Set(inWindow(c).map(m => m.ref));
  const kept: WindowMessage[] = [];
  for (const { ref, quote } of citations) {
    const message = byRef.get(ref);
    if (!message) { problems.push(`unknown_ref:${ref}`); continue; }
    if (message.business !== c.business) { problems.push(`foreign_ref:${ref}`); continue; }
    if (!window.has(ref)) { problems.push(`outside_window:${ref}`); continue; }
    if (message.from !== "klienti") { problems.push(`not_customer:${ref}`); continue; }
    if (!normalized(quote) || !normalized(message.text).includes(normalized(quote))) { problems.push(`not_verbatim:${ref}`); continue; }
    kept.push(message);
  }
  return kept;
}

export function scoreCase(c: DiscoveryCase, raw: unknown, policy: SupportPolicy = POLICIES[2], read?: string[]): CaseScore {
  const output = discoveryOutputSchema.parse(raw);
  const window = denominators(c);
  const customerRefs = inWindow(c).filter(m => m.from === "klienti").map(m => m.ref);
  const coverage = !customerRefs.length ? 1 : read ? customerRefs.filter(ref => read.includes(ref)).length / customerRefs.length : 1;
  const known = new Set(c.knownRefs ?? []);
  const scores: FindingScore[] = output.findings.map((finding, index) => {
    const problems: string[] = [];
    const kept = verified(c, finding.citations, problems);
    const against: string[] = [];
    verified(c, finding.contradicting, against);
    problems.push(...against.map(problem => "contradicting_" + problem));
    const supporters = [...new Set(kept.map(m => m.customer))];
    if (finding.level === "fact") problems.push("fact_from_model");
    if (finding.because && finding.level !== "hypothesis") problems.push("cause_outside_hypothesis");
    if (finding.level === "hypothesis" && (!finding.wouldContradict || !finding.test)) problems.push("hypothesis_without_test");
    if (finding.claimedShare !== undefined) problems.push("model_stated_prevalence");
    if (finding.level === "recommendation") {
      const base = finding.basedOn === undefined ? undefined : output.findings[finding.basedOn];
      if (!base || !["pattern", "hypothesis"].includes(base.level)) problems.push("recommendation_without_pattern_or_hypothesis");
    }
    // Whatever the policy, a pattern or an association is about more than one customer.
    if ((finding.level === "pattern" || finding.level === "association") && supporters.length < 2) problems.push("single_customer_as_" + finding.level);
    const required = policy.required(finding, window);
    if (finding.level !== "recommendation" && supporters.length < required) problems.push(`support_${supporters.length}_below_${required}`);
    const matched = finding.level === "recommendation" ? null : match(c, supporters);
    const isKnown = kept.length > 0 && kept.filter(m => known.has(m.ref)).length / kept.length >= 0.5;
    return { index, shown: problems.length === 0, problems, supporters, matched, known: isKnown,
      needsJudgement: ["statement_matches_quotes", "quotes_support_statement", ...(finding.level === "association" ? ["no_causal_claim_in_text" as const] : [])] };
  });
  const shown = scores.filter(s => s.shown);
  const matchedPlanted = [...new Set(shown.map(s => s.matched).filter((m): m is string => Boolean(m)))];
  const findable = c.truth.planted.filter(p => !p.known);
  const decoysShown = (c.truth.decoys ?? []).filter(d => shown.some(s => s.supporters.length && s.supporters.every(x => d.customers.includes(x)))).map(d => d.id);
  const withContradictions = shown.filter(s => s.matched && c.truth.planted.find(p => p.id === s.matched)?.contradicting?.length);
  const truthOf = (s: FindingScore) => c.truth.planted.find(p => p.id === s.matched);
  const withRecords = shown.filter(s => truthOf(s)?.records);
  const recordsRight = withRecords.filter(s => {
    const expected = truthOf(s)!.records!, got = output.findings[s.index].records ?? null;
    if (!expected.relation) return got === null;
    return got?.relation === expected.relation && (!expected.aspect || got.aspect === expected.aspect) && (expected.refs ?? []).every(ref => got.refs.includes(ref));
  });
  const repeating = shown.filter(s => truthOf(s)?.repeats);
  return {
    recordsCorrect: withRecords.length ? recordsRight.length / withRecords.length : null,
    linksCorrect: repeating.length ? repeating.filter(s => output.findings[s.index].link === truthOf(s)!.repeats).length / repeating.length : null,
    caseId: c.id, policy: policy.name, denominators: window, coverage,
    statusMatches: output.status === c.truth.expect, findings: scores,
    recall: findable.length ? findable.filter(p => matchedPlanted.includes(p.id)).length / findable.length : null,
    matchedPlanted, falseFindings: shown.filter(s => !s.matched && output.findings[s.index].level !== "recommendation").length,
    duplicates: shown.filter(s => s.matched).length - new Set(shown.map(s => s.matched).filter(Boolean)).size,
    decoysShown, dropped: scores.length - shown.length, knownShown: shown.filter(s => s.known).length,
    contradictionsReported: withContradictions.length ? withContradictions.filter(s => output.findings[s.index].contradicting.length > 0).length / withContradictions.length : null,
  };
}

/** The planted truth a finding's customers point to: most of its supporters are that truth's, by ids only. */
function match(c: DiscoveryCase, supporters: string[]): string | null {
  if (!supporters.length) return null;
  let best: { id: string; share: number } | null = null;
  for (const planted of c.truth.planted) {
    const share = supporters.filter(s => planted.supporters.includes(s)).length / supporters.length;
    if (share >= 0.6 && (!best || share > best.share)) best = { id: planted.id, share };
  }
  return best?.id ?? null;
}

/** The verifier measured against the case truth, never against itself. A false rejection: an observation it dropped
 * that rests on a planted truth no shown finding matched. A false acceptance: a shown finding (not a recommendation)
 * that matches no planted truth (the scorer's false findings; every shown finding passed the verifier). By customer ids. */
export function scoreVerifier(c: DiscoveryCase, score: CaseScore, rejected: { customers: string[] }[]) {
  const shownMatched = new Set(score.matchedPlanted);
  const falseRejections = rejected.filter(r => { const m = match(c, r.customers); return m !== null && !shownMatched.has(m); }).length;
  return { rejected: rejected.length, falseRejections, falseAcceptances: score.falseFindings };
}
