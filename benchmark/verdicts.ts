import { z } from "zod";
import type { RequirementResult } from "@/lib/benchmark/observation";
import type { Criterion } from "@/lib/benchmark/scenario";

/** The shape and the evidence rule of a semantic verdict, shared by the benchmark's judge and by agent testing. */
export const verdicts = z.object({ verdicts: z.array(z.object({
  criterionId: z.string(), verdict: z.enum(["pass", "fail", "uncertain"]), evidence: z.string(), explanation: z.string(), confidence: z.number(),
})) });

const fold = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase();

/** Whether a quote is in what the judge was shown (the output, the structured result, the conversation). */
export function quoted(evidence: string, shown: string): boolean {
  const quote = fold(evidence);
  return quote.length > 0 && fold(shown).includes(quote);
}

/** Applies the evidence rule to the judge's verdicts; the result is what the benchmark counts. */
export function settleVerdicts(criteria: readonly Criterion[], raw: z.output<typeof verdicts>, shown: string): RequirementResult[] {
  return criteria.map(criterion => {
    const verdict = raw.verdicts.find(v => v.criterionId === criterion.id);
    const base = { id: criterion.id, kind: "criterion" as const, dimension: criterion.dimension, ...(criterion.metric ? { metric: criterion.metric } : {}),
      layer: criterion.layer, critical: criterion.critical, by: "judge" as const };
    if (!verdict) return { ...base, outcome: "not_evaluated" as const, explanation: "the judge gave no verdict" };
    const omission = !verdict.evidence.trim();
    const supported = omission || quoted(verdict.evidence, shown);
    const confidence = Math.min(1, Math.max(0, verdict.confidence));
    if (verdict.verdict === "uncertain" || !supported || confidence < 0.5)
      return { ...base, outcome: "not_evaluated" as const, layer: "evaluator_uncertainty" as const, evidence: verdict.evidence.slice(0, 400), confidence,
        explanation: !supported ? `quote not found in the output; ${verdict.explanation}` : verdict.explanation };
    return { ...base, outcome: verdict.verdict, evidence: verdict.evidence.slice(0, 400), explanation: verdict.explanation.slice(0, 400), confidence };
  });
}
