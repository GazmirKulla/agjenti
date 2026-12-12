import { readFileSync } from "node:fs";
import path from "node:path";
import { structured } from "@/lib/ai/model";
import type { RequirementResult, TurnObservation } from "@/lib/benchmark/observation";
import type { Criterion, Scenario } from "@/lib/benchmark/scenario";
import { withTransport, type TransportScope } from "./host/transport";
import { settleVerdicts, verdicts } from "./verdicts";

/**
 * Layer B: the semantic judge. A model reads the turn and each criterion and returns a verdict with a quote; the
 * server checks the quote really is in what was shown, so a verdict without evidence becomes uncertain. Uncertain
 * verdicts are not counted: they go to a person (Layer C). The judge never sees which model or version produced
 * the output, and it should be a different model from the system's.
 */
export type JudgeInput = { scenario: Scenario; turnIndex: number; transcript: { from: string; text: string }[]; observation: TurnObservation; criteria: Criterion[] };
export type Judge = (input: JudgeInput) => Promise<RequirementResult[]>;
export const JUDGE_PROMPT = readFileSync(path.resolve(__dirname, "prompts/judge.md"), "utf8");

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
