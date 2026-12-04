import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { calibrate, reviewItems, reviewRecordSchema, type Calibration, type ReviewRecord } from "@/lib/benchmark/review";
import type { RunResult } from "@/lib/benchmark/run";
import type { Scenario } from "@/lib/benchmark/scenario";

/**
 * Files for human review. A judged run writes review-sheet.json: each judged requirement with the statement and the
 * text the judge read, without the judge's verdict. A reviewer copies items to benchmark/reviews/<name>.json as review
 * records (contract aib-review-1) with their own outcome. Calibration pairs those records with the runs they name.
 */
export const REVIEWS_DIR = path.join(process.cwd(), "benchmark", "reviews");

export function writeReviewSheet(dir: string, run: RunResult, scenarios: readonly Scenario[]) {
  const statements = new Map(scenarios.flatMap(s => s.turns.flatMap(t => t.criteria.map(c => [`${s.id}/${c.id}`, `${c.polarity === "must_not" ? "MUST NOT: " : "MUST: "}${c.statement}`] as const))));
  writeFileSync(path.join(dir, "review-sheet.json"), JSON.stringify(reviewItems(run, statements), null, 1));
}

/** Every valid review record in the repository; an invalid file is reported, never silently skipped. */
export function loadReviews(dir = REVIEWS_DIR): ReviewRecord[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith(".json")).flatMap(file => {
    const raw = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as unknown;
    const list = Array.isArray(raw) ? raw : [raw];
    return list.map((item, index) => {
      const parsed = reviewRecordSchema.safeParse(item);
      if (!parsed.success) throw new Error(`invalid review record ${file}[${index}]: ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    });
  });
}

/** Calibration of the judge from every run the reviews name that is still on disk, plus this run. */
export function calibrationFor(out: string, current: RunResult): Calibration {
  const reviews = loadReviews();
  const runs = new Map<string, RunResult>([[current.meta.id, current]]);
  for (const id of new Set(reviews.map(r => r.runId))) {
    const file = path.join(out, id, "run.json");
    if (!runs.has(id) && existsSync(file)) runs.set(id, JSON.parse(readFileSync(file, "utf8")) as RunResult);
  }
  return calibrate([...runs.values()], reviews);
}
