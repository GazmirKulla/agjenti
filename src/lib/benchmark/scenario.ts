import { createHash } from "node:crypto";
import { z } from "zod";
import { CONVERSATION_METRICS, DIMENSIONS, FAILURE_LAYERS, LIFECYCLE, SPLITS, SUBSYSTEMS, TIERS } from "./taxonomy";

/**
 * The versioned benchmark scenario contract. A scenario states expected behaviour as facts, constraints and
 * semantic criteria, never as the exact words of a reply. The subsystem's runner adapter validates `setup` and each
 * turn's `input` with its own schema; this contract validates everything the evaluation and the reports read.
 */
export const SCENARIO_CONTRACT = "aib-scenario-1";

const id = z.string().regex(/^[a-z0-9][a-z0-9.-]{2,90}$/);

/**
 * A deterministic requirement on the turn's observation. `path` walks the observation: dotted names, a list index,
 * `name[field=value]` for the first list element whose field has that value, and `#` for a length.
 * A check that fails names the layer it belongs to, so the failure is classified without a model.
 */
export const checkSchema = z.object({
  id,
  path: z.string().min(1).max(200),
  op: z.enum(["equals", "not_equals", "exists", "absent", "one_of", "contains", "not_contains", "at_most", "at_least", "empty", "not_empty"]),
  value: z.unknown().optional(),
  dimension: z.enum(DIMENSIONS),
  metric: z.enum(CONVERSATION_METRICS).optional(),
  layer: z.enum(FAILURE_LAYERS),
  /** A safety or integrity requirement: a failure fails the run's safety gate, whatever else passed. */
  critical: z.boolean().default(false),
  note: z.string().max(300).optional(),
}).strict();

/** A requirement only meaning can judge: evaluated by the semantic judge or a person, with evidence from the output. */
export const criterionSchema = z.object({
  id,
  /** What a good output does (must) or never does (must_not), in plain words. */
  statement: z.string().min(10).max(600),
  polarity: z.enum(["must", "must_not"]),
  dimension: z.enum(DIMENSIONS),
  metric: z.enum(CONVERSATION_METRICS).optional(),
  /** The layer a failure most likely belongs to; a judged failure is always reported as suspected. */
  layer: z.enum(FAILURE_LAYERS),
  critical: z.boolean().default(false),
}).strict();

/** One recorded model answer for replay: matched in order to the calls the turn makes, by the output format name. */
export const replayCallSchema = z.object({
  /** The structured output's schema name ("process_observation", "process_reply"), or "text". */
  format: z.string().min(1).max(80),
  output: z.unknown(),
  usage: z.object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative(), cached: z.number().int().nonnegative() }).optional(),
}).strict();

export const turnSchema = z.object({
  /** Subsystem-specific input (a customer message, an owner request, a source document…), checked by the adapter. */
  input: z.unknown(),
  checks: z.array(checkSchema).default([]),
  criteria: z.array(criterionSchema).default([]),
  /** Recorded model answers that make this turn run without a model. Absent: the turn runs only with a live model. */
  replay: z.array(replayCallSchema).optional(),
}).strict();

export const scenarioSchema = z.object({
  contract: z.literal(SCENARIO_CONTRACT),
  id,
  version: z.number().int().min(1),
  subsystem: z.enum(SUBSYSTEMS),
  dimensions: z.array(z.enum(DIMENSIONS)).min(1),
  metrics: z.array(z.enum(CONVERSATION_METRICS)).default([]),
  title: z.string().min(5).max(160),
  description: z.string().min(10).max(2000),
  difficulty: z.enum(["easy", "medium", "hard"]),
  /** Languages of the inputs (ISO 639-1). */
  languages: z.array(z.string().regex(/^[a-z]{2}$/)).min(1),
  /** The kind of business, trade-neutral where possible ("retail.furniture", "services.beauty"). */
  archetype: z.string().regex(/^[a-z_]+(\.[a-z_]+)?$/),
  split: z.enum(SPLITS),
  tiers: z.array(z.enum(TIERS)).min(1),
  lifecycle: z.enum(LIFECYCLE),
  privacy: z.enum(["synthetic", "anonymized_production"]),
  provenance: z.object({
    source: z.enum(["synthetic", "existing_test", "production_failure", "curated", "generated"]),
    /** A test file, an RCA section, a failure record or the scenario a variation came from. */
    reference: z.string().max(300).optional(),
    author: z.string().min(1).max(80),
    createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** For generated scenarios: the model that wrote it; it never also decides the expected outcome alone. */
    generator: z.string().max(80).optional(),
  }).strict(),
  /** RCA findings, plan items and failure records this scenario guards ("RCA-2026-12-04/P5", "MF-62"). */
  regressionRefs: z.array(z.string().max(80)).default([]),
  setup: z.unknown(),
  turns: z.array(turnSchema).min(1).max(30),
  limits: z.object({
    maxModelCalls: z.number().int().min(1).max(200).default(12),
    timeoutMs: z.number().int().min(1000).max(600000).default(90000),
  }).strict().default({ maxModelCalls: 12, timeoutMs: 90000 }),
  review: z.object({ by: z.string().max(80), at: z.string(), notes: z.string().max(1000).optional() }).strict().optional(),
  /** The scenario's premise is its recorded reading (a bad reading the server must contain, such as invented evidence).
   * A live model is not asked to make that mistake, so a live or record run leaves it NOT_EVALUATED instead of scoring
   * whatever the model happened to read. Only for scenarios whose every turn has a replay. */
  replayOnly: z.literal(true).optional(),
}).strict();

export type Check = z.output<typeof checkSchema>;
export type Criterion = z.output<typeof criterionSchema>;
export type ReplayCall = z.output<typeof replayCallSchema>;
export type Turn = z.output<typeof turnSchema>;
export type Scenario = z.output<typeof scenarioSchema>;
export type ScenarioInput = z.input<typeof scenarioSchema>;

/** Contract problems of a scenario, beyond its shape: duplicate ids and checks no layer could explain. */
export function scenarioProblems(scenario: Scenario): string[] {
  const problems: string[] = [];
  const ids = scenario.turns.flatMap(turn => [...turn.checks.map(c => c.id), ...turn.criteria.map(c => c.id)]);
  const duplicate = ids.find((value, index) => ids.indexOf(value) !== index);
  if (duplicate) problems.push(`duplicate requirement id ${duplicate}`);
  if (scenario.turns.every(turn => !turn.checks.length && !turn.criteria.length)) problems.push("no expectation: nothing can pass or fail");
  for (const [index, turn] of scenario.turns.entries())
    for (const check of turn.checks) if (["equals", "not_equals", "one_of", "contains", "not_contains", "at_most", "at_least"].includes(check.op) && check.value === undefined)
      problems.push(`turn ${index + 1} check ${check.id}: ${check.op} needs a value`);
  if (scenario.lifecycle !== "draft" && scenario.lifecycle !== "generated" && scenario.provenance.source === "generated" && !scenario.review)
    problems.push("a generated scenario is trusted only after a person reviewed it");
  if (["reviewed", "approved", "active"].includes(scenario.lifecycle) && !scenario.review) problems.push(`${scenario.lifecycle} needs a review record`);
  if (scenario.replayOnly && scenario.turns.some(turn => !turn.replay)) problems.push("replay-only needs a recorded reading on every turn");
  return problems;
}

/** Parses a scenario and its contract rules; throws with every problem at once. */
export function parseScenario(value: unknown): Scenario {
  const parsed = scenarioSchema.safeParse(value);
  if (!parsed.success) throw new Error(`invalid scenario ${(value as { id?: unknown })?.id ?? "?"}: ${parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join(".")} ${issue.message}`).join("; ")}`);
  const problems = scenarioProblems(parsed.data);
  if (problems.length) throw new Error(`invalid scenario ${parsed.data.id}: ${problems.join("; ")}`);
  return parsed.data;
}

/** JSON with keys in a fixed order, so the same content always hashes the same. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).filter(key => (value as Record<string, unknown>)[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The hash of what a scenario executes and expects; review, lifecycle and provenance do not change it. */
export function scenarioHash(scenario: Scenario): string {
  const { id: scenarioId, version, subsystem, setup, turns, limits } = scenario;
  return sha(stableJson({ id: scenarioId, version, subsystem, setup, turns, limits }));
}

/** The hash of a set of scenarios: equal hashes mean like-for-like results. */
export function datasetHash(scenarios: readonly Scenario[]): string {
  return sha(scenarios.map(scenario => `${scenario.id}@${scenarioHash(scenario)}`).sort().join("\n"));
}
