import { z } from "zod";
import type { RunResult } from "./run";
import { cohenKappa, wilson } from "./stats";

/**
 * Human review of judged requirements (Layer C), and the judge's calibration against it. A person reads the turn
 * and gives their own outcome for a criterion; the judge's outcome is never shown as the answer. Agreement is
 * reported as Cohen's κ with the raw agreement and the cases where they disagree; a judge with κ below the
 * threshold, or too few reviews, is reported as not calibrated, and its results stay provisional.
 */
export const REVIEW_CONTRACT = "aib-review-1";
export const reviewRecordSchema = z.object({
  contract: z.literal(REVIEW_CONTRACT),
  runId: z.string().min(1),
  scenarioId: z.string().min(1),
  scenarioHash: z.string().min(1),
  attempt: z.number().int().positive(),
  turn: z.number().int().nonnegative(),
  requirementId: z.string().min(1),
  outcome: z.enum(["pass", "fail", "unsure"]),
  reviewer: z.string().min(1),
  at: z.string().min(1),
  note: z.string().max(2000).optional(),
}).strict();
export type ReviewRecord = z.infer<typeof reviewRecordSchema>;

/** What a person is asked to review: every requirement the judge decided, without the judge's verdict. */
export type ReviewItem = Omit<ReviewRecord, "contract" | "outcome" | "reviewer" | "at" | "note"> & { statement: string; text: string };

export function reviewItems(run: RunResult, statements: Map<string, string>): ReviewItem[] {
  return run.attempts.flatMap(attempt => attempt.turns.flatMap(turn => turn.requirements
    .filter(r => r.by === "judge" && (r.outcome === "pass" || r.outcome === "fail"))
    .map(r => ({ runId: run.meta.id, scenarioId: attempt.scenarioId, scenarioHash: attempt.scenarioHash, attempt: attempt.attempt, turn: turn.index,
      requirementId: r.id, statement: statements.get(`${attempt.scenarioId}/${r.id}`) ?? r.id, text: turn.observation.text ?? "" }))));
}

export const CALIBRATION = { minReviews: 30, minKappa: 0.6 } as const;
export type Calibration = {
  reviewed: number; agreement: number | null; kappa: number | null; calibrated: boolean; reason: string;
  /** Where the judge and the person disagree: what to read first. */
  disagreements: { scenarioId: string; turn: number; requirementId: string; judge: string; human: string }[];
  falsePass: number; falseFail: number; agreementInterval: { low: number; high: number } | null;
};

/** Pairs each review with the judge's outcome on the same scenario version; reviews of a changed scenario do not count. */
export function calibrate(runs: RunResult[], reviews: ReviewRecord[]): Calibration {
  const judged = new Map<string, { outcome: string; hash: string }>();
  for (const run of runs) for (const attempt of run.attempts) for (const turn of attempt.turns) for (const r of turn.requirements)
    if (r.by === "judge" && (r.outcome === "pass" || r.outcome === "fail"))
      judged.set(`${run.meta.id}/${attempt.scenarioId}/${attempt.attempt}/${turn.index}/${r.id}`, { outcome: r.outcome, hash: attempt.scenarioHash });
  const pairs: [string, string][] = [];
  const disagreements: Calibration["disagreements"] = [];
  for (const review of reviews) {
    if (review.outcome === "unsure") continue;
    const judge = judged.get(`${review.runId}/${review.scenarioId}/${review.attempt}/${review.turn}/${review.requirementId}`);
    if (!judge || judge.hash !== review.scenarioHash) continue;
    pairs.push([judge.outcome, review.outcome]);
    if (judge.outcome !== review.outcome) disagreements.push({ scenarioId: review.scenarioId, turn: review.turn, requirementId: review.requirementId, judge: judge.outcome, human: review.outcome });
  }
  const agreed = pairs.filter(([a, b]) => a === b).length;
  const kappa = cohenKappa(pairs);
  const calibrated = pairs.length >= CALIBRATION.minReviews && kappa !== null && kappa >= CALIBRATION.minKappa;
  const reason = pairs.length < CALIBRATION.minReviews ? `${pairs.length} of ${CALIBRATION.minReviews} reviews needed`
    : kappa === null ? "agreement undefined (one label only)" : kappa < CALIBRATION.minKappa ? `κ ${kappa.toFixed(2)} below ${CALIBRATION.minKappa}` : "calibrated";
  return { reviewed: pairs.length, agreement: pairs.length ? agreed / pairs.length : null, kappa, calibrated, reason, disagreements,
    falsePass: pairs.filter(([j, h]) => j === "pass" && h === "fail").length, falseFail: pairs.filter(([j, h]) => j === "fail" && h === "pass").length,
    agreementInterval: wilson(agreed, pairs.length) };
}
