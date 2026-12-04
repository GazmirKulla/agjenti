import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { structured } from "@/lib/ai/model";
import type { RequirementResult, TurnObservation } from "@/lib/benchmark/observation";
import type { Criterion, Scenario } from "@/lib/benchmark/scenario";
import { withTransport, type TransportScope } from "./host/transport";

/**
 * Layer B: the semantic judge. A model reads the turn and each criterion and returns a verdict with a quote; the
 * server checks the quote really is in what was shown, so a verdict without evidence becomes uncertain. Uncertain
 * verdicts are not counted: they go to a person (Layer C). The judge never sees which model or version produced
 * the output, and it should be a different model from the system's.
 */
export type JudgeInput = { scenario: Scenario; turnIndex: number; transcript: { from: string; text: string }[]; observation: TurnObservation; criteria: Criterion[] };
export type Judge = (input: JudgeInput) => Promise<RequirementResult[]>;
export const JUDGE_PROMPT = readFileSync(path.resolve(__dirname, "prompts/judge.md"), "utf8");

const verdicts = z.object({ verdicts: z.array(z.object({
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

/** A judge that calls `model` through the app's model port, on its own transport scope (counted apart from the system). */
export function modelJudge(model: string, network: typeof fetch, usage: { calls: TransportScope["calls"] }): Judge {
  return async ({ scenario, transcript, observation, criteria }) => {
    const shown = [observation.text ?? "", JSON.stringify(observation.output), ...transcript.map(t => t.text)].join("\n");
    const scope: TransportScope = { mode: "live", models: { customer: model, assistant: model, utility: model }, replay: [], recorded: [], calls: [], maxCalls: 2, network };
    const result = await withTransport(scope, () => structured({ role: "utility", name: "aib_judgement", schema: verdicts, timeoutMs: 60000, maxOutputTokens: 3000,
      instructions: JUDGE_PROMPT,
      input: JSON.stringify({ business: scenario.setup, conversation: transcript, produced: { text: observation.text ?? null, result: observation.output },
        criteria: criteria.map(c => ({ id: c.id, polarity: c.polarity, statement: c.statement })) }) }));
    usage.calls.push(...scope.calls);
    if (!result.ok) throw new Error(`judge_${result.reason}`);
    return settleVerdicts(criteria, result.value, shown);
  };
}
