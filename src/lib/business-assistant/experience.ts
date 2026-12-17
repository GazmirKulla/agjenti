import { createHash } from "node:crypto";
import { countCustomers } from "./customer-count";

/**
 * Phase 6 experience learning (docs/audits/proactive-6-learning.md §2). Pure: counts over what the business's own
 * history recorded (proposals and the owner's decisions on them, execution receipts as the outcome history saw them,
 * measured outcomes, the owner's feedback on readings and notices, discovery findings, continuations). No model, no text
 * read for meaning: every label below is arithmetic over stored codes.
 *
 * What it may say, and what it may not:
 *   worked       measured outcomes of an operation mostly "improved". Correlation only: the situation changed after the
 *                action; nothing shows the action caused it (causal is always false).
 *   did_not_help measured outcomes mostly "no_change".
 *   failed       executions that failed or whose effect is unknown are a large share of the attempts.
 *   mixed        measured, neither way.
 *   uncertain    too little measured observation to say anything (fewer than MIN_MEASURED sufficient outcomes).
 * Every statement carries its counts and the refs it rests on, so a reflection can cite it and the owner can check it.
 */
export const EXPERIENCE_VERSION = "experience-1";
export const MIN_MEASURED = 2;
export const MAJORITY = 2 / 3;
export const EXPERIENCE_DAYS = 90;
/** business_attention_findings.customers holds at most 500 (its check): a full list may leave supporters out. */
const FINDING_CUSTOMERS_CAP = 500;

export type ExperienceInput = {
  actions: { id: string; operation: string; sourceKind: string; state: string; continuationId: string | null; learningNoteId: string | null }[];
  /** The latest outcome of each executed or uncertain action (Phase 5). */
  outcomes: { actionId: string; verdict: string; sufficient: boolean; execution: string }[];
  readingFeedback: { readingId: string; choice: string }[];
  noticeFeedback: { kind: string; state: string }[];
  /** customers: every reading's supporters as stored (null: one the window could not identify); only their count leaves. */
  findings: { id: string; level: string; timesObserved: number; customers: readonly (string | null)[] }[];
  continuations: { id: string; state: string; resultCode: string | null }[];
};

export type ExperienceLabel = "worked" | "did_not_help" | "failed" | "mixed" | "uncertain";
export type ExperienceFact = {
  /** Short ref the reflection cites (x1 ...), assigned in a stable order. */
  ref: string;
  subject: string;
  label: ExperienceLabel | "observed";
  counts: Record<string, number>;
  /** Typed refs of the stored records (action:<id>, finding:<id>, reading:<id>, continuation:<id>). */
  evidence: string[];
  causal: false;
};
export type Experience = { version: typeof EXPERIENCE_VERSION; facts: ExperienceFact[]; hash: string };

const count = <T>(items: T[], key: (item: T) => string) => items.reduce<Record<string, number>>((all, item) => {
  const k = key(item); all[k] = (all[k] ?? 0) + 1; return all;
}, {});

/** The label of an operation's history: arithmetic over counts, never over text. */
export function labelOf(counts: Record<string, number>): ExperienceLabel {
  const improved = counts.improved ?? 0, unchanged = counts.no_change ?? 0;
  const failures = (counts.failed ?? 0) + (counts.execution_uncertain ?? 0);
  const attempts = (counts.executed ?? 0) + (counts.failed ?? 0) + (counts.uncertain ?? 0);
  if (attempts >= MIN_MEASURED && failures / attempts >= 0.5) return "failed";
  const measured = improved + unchanged;
  if (measured < MIN_MEASURED) return "uncertain";
  if (improved / measured >= MAJORITY) return "worked";
  if (unchanged / measured >= MAJORITY) return "did_not_help";
  return "mixed";
}

export function summarizeExperience(input: ExperienceInput): Experience {
  const facts: Omit<ExperienceFact, "ref">[] = [];
  const outcomeOf = new Map(input.outcomes.map(o => [o.actionId, o]));

  // Per operation: the owner's decisions and the measured outcomes of what ran.
  const operations = [...new Set(input.actions.map(a => a.operation))].sort();
  for (const operation of operations) {
    const actions = input.actions.filter(a => a.operation === operation);
    const counts: Record<string, number> = { proposed: actions.length, ...count(actions, a => a.state) };
    for (const action of actions) {
      const outcome = outcomeOf.get(action.id);
      if (!outcome) continue;
      // Only a sufficient outcome counts as measured; a pending one says nothing yet.
      const key = outcome.sufficient ? outcome.verdict : "pending";
      counts[key] = (counts[key] ?? 0) + 1;
    }
    facts.push({ subject: `operation:${operation}`, label: labelOf(counts), counts, evidence: actions.slice(0, 12).map(a => `action:${a.id}`), causal: false });
  }

  // Where proposals came from, and how the owner received them (approved = decided to run).
  const origins = [...new Set(input.actions.map(a => a.continuationId ? "continuation" : a.learningNoteId ? "learning" : a.sourceKind))].sort();
  for (const origin of origins) {
    const actions = input.actions.filter(a => (a.continuationId ? "continuation" : a.learningNoteId ? "learning" : a.sourceKind) === origin);
    const counts = count(actions, a => ["executing", "executed", "failed", "uncertain"].includes(a.state) ? "approved" : a.state);
    facts.push({ subject: `origin:${origin}`, label: "observed", counts, evidence: actions.slice(0, 12).map(a => `action:${a.id}`), causal: false });
  }

  if (input.readingFeedback.length) facts.push({ subject: "feedback:readings", label: "observed", counts: count(input.readingFeedback, f => f.choice),
    evidence: input.readingFeedback.slice(0, 12).map(f => `reading:${f.readingId}`), causal: false });
  if (input.noticeFeedback.length) for (const [kind, items] of Object.entries(groupBy(input.noticeFeedback, f => f.kind)).sort(([a], [b]) => a.localeCompare(b)))
    facts.push({ subject: `feedback:notice:${kind}`, label: "observed", counts: count(items, f => f.state), evidence: [`notice:${kind}`], causal: false });

  if (input.findings.length) {
    const recurring = input.findings.filter(f => f.timesObserved >= 2);
    // Customers each once across the findings (customer-count.ts), never the sum of their support: findings share
    // customers. A lower bound is named as one (customers_at_least), never given as the exact number.
    const customers = countCustomers(input.findings.map(f => ({ ids: f.customers, partial: f.customers.length >= FINDING_CUSTOMERS_CAP })));
    facts.push({ subject: "findings", label: "observed", counts: { ...count(input.findings, f => `level_${f.level}`), recurring: recurring.length,
      [customers.exact ? "customers" : "customers_at_least"]: customers.count },
      evidence: [...recurring, ...input.findings.filter(f => f.timesObserved < 2)].slice(0, 12).map(f => `finding:${f.id}`), causal: false });
  }
  if (input.continuations.length) facts.push({ subject: "continuations", label: "observed",
    counts: { ...count(input.continuations, c => c.state), ...count(input.continuations.filter(c => c.resultCode), c => `code_${c.resultCode}`) },
    evidence: input.continuations.slice(0, 12).map(c => `continuation:${c.id}`), causal: false });

  const numbered = facts.map((fact, i) => ({ ref: `x${i + 1}`, ...fact }));
  return { version: EXPERIENCE_VERSION, facts: numbered,
    hash: createHash("sha256").update(JSON.stringify([EXPERIENCE_VERSION, numbered.map(({ subject, counts }) => [subject, counts])])).digest("hex") };
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  return items.reduce<Record<string, T[]>>((all, item) => { (all[key(item)] ??= []).push(item); return all; }, {});
}
