import type { ScenarioAttempt } from "./observation";
import { z } from "zod";
import { FAILURE_LAYERS, MODEL_MODES, OUTCOMES, SPLITS, SUBSYSTEMS, TIERS, type ModelMode, type Split, type Subsystem, type Tier } from "./taxonomy";

/** The rubric of the semantic judge; a change to the judge prompt or its contract bumps it. */
export const RUBRIC_VERSION = "aib-rubric-1";
export const RUN_CONTRACT = "aib-run-1";

/** Everything needed to compare two runs like for like. */
export type RunMeta = {
  contract: typeof RUN_CONTRACT;
  id: string;
  createdAt: string;
  finishedAt: string | null;
  status: "running" | "completed" | "cancelled" | "failed";
  tier: Tier;
  mode: ModelMode;
  gitCommit: string | null;
  gitDirty: boolean;
  models: Record<"customer" | "assistant" | "utility", string>;
  judgeModel: string | null;
  promptHash: string;
  datasetVersion: string;
  datasetHash: string;
  rubricVersion: string;
  evaluationVersion?: string;
  taxonomyVersion: string;
  repeats: number;
  filters: { splits: Split[]; subsystems: Subsystem[]; scenarioIds: string[] };
  environment: { node: string; platform: string };
  budget: { maxModelCalls: number; maxCostUsd: number | null };
  /** Why the run stopped early, when it did. */
  stopReason?: string;
  notes?: string;
};

export type RunResult = { meta: RunMeta; attempts: ScenarioAttempt[] };

/**
 * A run file read back (uploaded to the Lab): the record is checked field by field; each attempt's shape is checked
 * so a scorecard built from it cannot read a missing field. Requirement outcomes are re-counted from the turns by
 * whoever builds the scorecard; a summary inside the file is never trusted.
 */
const requirement = z.object({ id: z.string(), kind: z.enum(["check", "criterion"]), outcome: z.enum(OUTCOMES), dimension: z.string(), metric: z.string().optional(),
  layer: z.enum(FAILURE_LAYERS), critical: z.boolean(), evidence: z.string().optional(), explanation: z.string().optional(), confidence: z.number().optional(),
  by: z.enum(["deterministic", "judge", "human"]) });
const call = z.object({ format: z.string(), role: z.enum(["customer", "assistant", "utility", "unknown"]), model: z.string(), latencyMs: z.number(), inputTokens: z.number(),
  outputTokens: z.number(), cachedTokens: z.number(), ok: z.boolean(), replayed: z.boolean(), configuration: z.object({ instructionHash: z.string().nullable(), maxOutputTokens: z.number().nullable(),
    temperature: z.number().nullable(), topP: z.number().nullable(), reasoningEffort: z.string().nullable() }).optional() });
const attemptSchema = z.object({
  scenarioId: z.string().min(1).max(120), scenarioVersion: z.number().int(), scenarioHash: z.string().min(1), attempt: z.number().int().positive(), outcome: z.enum(OUTCOMES),
  reason: z.string().optional(), latencyMs: z.number(), inputTokens: z.number(), outputTokens: z.number(), cachedTokens: z.number(), costUsd: z.number().nullable(), startedAt: z.string(),
  diagnoses: z.array(z.object({ layer: z.enum(FAILURE_LAYERS), status: z.enum(["verified", "suspected"]), reason: z.string(), requirementId: z.string().optional(), turn: z.number().optional(), codeRefs: z.array(z.string()) })),
  turns: z.array(z.object({ index: z.number().int(), requirements: z.array(requirement), observation: z.object({
    output: z.record(z.string(), z.unknown()), text: z.string().optional(), stages: z.array(z.string()), latencyMs: z.number(), modelCalls: z.array(call),
    error: z.object({ code: z.string(), layer: z.enum(FAILURE_LAYERS), verified: z.boolean() }).optional() }) })),
});
const metaSchema = z.object({
  contract: z.literal(RUN_CONTRACT), id: z.string().min(8).max(120), createdAt: z.string(), finishedAt: z.string().nullable(),
  status: z.enum(["running", "completed", "cancelled", "failed"]), tier: z.enum(TIERS), mode: z.enum(MODEL_MODES), gitCommit: z.string().nullable(), gitDirty: z.boolean(),
  models: z.object({ customer: z.string(), assistant: z.string(), utility: z.string() }), judgeModel: z.string().nullable(), promptHash: z.string(),
  evaluationVersion: z.string().optional(), datasetVersion: z.string(), datasetHash: z.string(), rubricVersion: z.string(), taxonomyVersion: z.string(), repeats: z.number().int().min(1).max(100),
  filters: z.object({ splits: z.array(z.enum(SPLITS)), subsystems: z.array(z.enum(SUBSYSTEMS)), scenarioIds: z.array(z.string()) }),
  environment: z.object({ node: z.string(), platform: z.string() }), budget: z.object({ maxModelCalls: z.number(), maxCostUsd: z.number().nullable() }),
  stopReason: z.string().optional(), notes: z.string().optional(),
});
export function parseRunResult(raw: unknown): RunResult {
  const parsed = z.object({ meta: metaSchema, attempts: z.array(attemptSchema).max(20000) }).safeParse(raw);
  if (!parsed.success) throw new Error(`invalid run file: ${parsed.error.issues.slice(0, 3).map(i => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  return parsed.data as RunResult;
}
