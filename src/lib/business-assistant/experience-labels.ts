import type { ExperienceFact } from "./experience";

/**
 * How the business's own history is named to the owner: what each experience fact counts, its label, and its counts.
 * Display text owned by the server's contract (experience.ts codes), shared by the Mësimet panel and the Assistant's
 * experience reader so both say the same thing. Never read back to interpret anything.
 */
export const LABEL_TEXT: Record<ExperienceFact["label"], string> = {
  worked: "Pas këtij veprimi situata u përmirësua shumicën e herëve. Kjo është lidhje në kohë, jo provë se e shkaktoi veprimi.",
  did_not_help: "Shumicën e herëve, pas këtij veprimi situata nuk ndryshoi.",
  failed: "Shpesh nuk u krye, ose nuk dihet nëse u krye.",
  mixed: "Rezultatet e matura janë të përziera.",
  uncertain: "Ende është matur shumë pak për të thënë nëse ndihmon.",
  observed: "",
};
const COUNT_TEXT: Record<string, string> = {
  proposed: "propozuar", approved: "miratuar", executing: "në kryerje", executed: "kryer", failed: "dështuar", uncertain: "pa u ditur nëse u krye",
  rejected: "refuzuar", expired: "skaduar", improved: "u përmirësua", no_change: "pa ndryshim", pending: "në pritje të matjes", inconclusive: "pa përfundim",
  execution_uncertain: "kryerja e pasigurt", not_measurable: "e pamatshme", followed: "u ndoq", useful: "i dobishëm", not_useful: "jo i dobishëm",
  incorrect: "i pasaktë", acknowledged: "parë", dismissed: "hequr", snoozed: "shtyrë", resolved: "zgjidhur", recurring: "të përsëritura",
  customers: "klientë", customers_at_least: "klientë të paktën (pa ata që nuk u identifikuan)", level_pattern: "të përsëritura te disa klientë", level_association: "lidhje mes dy gjërave", level_hypothesis: "hipoteza",
  waiting: "presin përgjigje", ready: "gati", resuming: "po përgatiten", resumed: "u përgatitën", concluded: "pa veprim", superseded: "vetëm për klientët",
  cancelled: "mbyllur pa përgjigje",
};
const ORIGIN_TEXT: Record<string, string> = { finding: "Nga zbulimet", reading: "Nga leximi i rasteve", continuation: "Pas përgjigjes sate", learning: "Nga mësimet" };

export function subjectText(fact: ExperienceFact, operations: Record<string, string>) {
  const [kind, ...rest] = fact.subject.split(":");
  const value = rest.join(":");
  if (kind === "operation") return operations[value] ?? value;
  if (kind === "origin") return ORIGIN_TEXT[value] ?? value;
  if (fact.subject === "feedback:readings") return "Vlerësimet e tua për leximet";
  if (kind === "feedback") return "Vendimet e tua për njoftimet";
  if (kind === "findings") return "Zbulimet nga bisedat";
  if (kind === "continuations") return "Pyetjet për veprimet";
  return fact.subject;
}
export const countsText = (counts: Record<string, number>) => Object.entries(counts)
  .filter(([key, n]) => n > 0 && COUNT_TEXT[key]).map(([key, n]) => `${n} ${COUNT_TEXT[key]}`).join(" · ");

