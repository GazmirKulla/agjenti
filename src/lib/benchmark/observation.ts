import type { FailureLayer, Outcome } from "./taxonomy";

/** One model request a turn made, as the benchmark transport saw it. No prompt or output text is kept here. */
export type ModelCall = {
  /** The structured output's schema name, or "text". */
  format: string;
  role: "customer" | "assistant" | "utility" | "unknown";
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  ok: boolean;
  /** Answered from the scenario's recorded outputs, not by a model. */
  replayed: boolean;
  configuration?: { instructionHash: string | null; maxOutputTokens: number | null; temperature: number | null; topP: number | null; reasoningEffort: string | null };
};

/** A failure that stopped the turn, with the layer its code belongs to. */
export type TurnError = { code: string; layer: FailureLayer; /** Named by an observed code, not guessed. */ verified: boolean };

/**
 * What a subsystem adapter observed for one turn. `output` holds the structured result the checks read (state,
 * facts, effects, proposals); `text` the words a person reads (a reply, an answer), which the judge reads.
 */
export type TurnObservation = {
  output: Record<string, unknown>;
  text?: string;
  error?: TurnError;
  modelCalls: ModelCall[];
  latencyMs: number;
  /** Stage labels of the production trace (no data), for diagnosis. */
  stages: string[];
  /** Local replay diagnostic only; excluded from uploaded run records. */
  diagnostic?: { stage: string; value: unknown }[];
};

/** The outcome of one requirement of one turn. */
export type RequirementResult = {
  id: string;
  kind: "check" | "criterion";
  outcome: Outcome;
  dimension: string;
  metric?: string;
  layer: FailureLayer;
  critical: boolean;
  /** Deterministic: what the path held. Semantic: the quoted evidence and the judge's explanation. */
  evidence?: string;
  explanation?: string;
  confidence?: number;
  /** Who decided: the deterministic evaluator, the judge model or a person. */
  by: "deterministic" | "judge" | "human";
};

export type TurnResult = { index: number; observation: TurnObservation; requirements: RequirementResult[] };

/** A diagnosed failure: the layer, whether an observed code or check names it, and where to look. */
export type Diagnosis = { layer: FailureLayer; status: "verified" | "suspected"; reason: string; requirementId?: string; turn?: number; codeRefs: string[] };

/** One execution of one scenario. */
export type ScenarioAttempt = {
  scenarioId: string;
  scenarioVersion: number;
  scenarioHash: string;
  attempt: number;
  outcome: Outcome;
  /** Why the attempt could not be measured (no recorded outputs and no live model, a budget, a timeout…). */
  reason?: string;
  turns: TurnResult[];
  diagnoses: Diagnosis[];
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number | null;
  startedAt: string;
};
