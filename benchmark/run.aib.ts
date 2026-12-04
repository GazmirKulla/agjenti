/**
 * The AIB command line, run through the benchmark host:
 *   yarn aib --tier smoke                       replayed, free, deterministic (what the build runs)
 *   AIB_MODE=live AIB_ALLOW_PAID=1 yarn aib     the real model; refused without both flags and a model key
 * Options come from the environment (vitest owns argv): AIB_TIER, AIB_MODE, AIB_IDS, AIB_SUBSYSTEMS, AIB_SPLITS,
 * AIB_REPEATS, AIB_CONCURRENCY, AIB_MAX_CALLS, AIB_MAX_USD, AIB_MODEL_CUSTOMER/ASSISTANT/UTILITY, AIB_JUDGE_MODEL,
 * AIB_HELDOUT=1 (with a reason in AIB_HELDOUT_REASON), AIB_OUT (report directory), AIB_BASELINE (gate file).
 */
import { it } from "vitest";
import { executeRun, readRunEnv } from "./cli";

it("AIB run", async () => {
  const outcome = await executeRun(readRunEnv(process.env));
  if (outcome.gateFailures.length) throw new Error(`AIB gate failed:\n${outcome.gateFailures.join("\n")}`);
});
