import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DATASET_VERSION, loadDataset } from "@/lib/benchmark/dataset";
import { SCENARIO_CONTRACT, datasetHash, scenarioHash } from "@/lib/benchmark/scenario";
import { TAXONOMY_VERSION } from "@/lib/benchmark/taxonomy";
import { DEFAULT_AGENT_MODEL } from "@/lib/ai/model-roles";

/**
 * The frozen recommendation baseline (7 Dec 2026): what the later comparative evaluation runs as arm "baseline".
 * The baseline arm runs from its git tag, so later edits never change it; this manifest records what that tag
 * contains and this test keeps the baseline's scenarios unchanged in the repository (a changed case is a new case).
 * Prompt hashes are recorded, not enforced: the inbox prompt belongs to the Conversational Intelligence initiative.
 * Regenerate only for a new baseline: AIB_WRITE_BASELINE=1 yarn aib:smoke benchmark/baseline-manifest.test.ts
 */
const ROOT = path.resolve(__dirname, "..");
const MANIFEST = path.resolve(__dirname, "baselines/recommendation-2026-12-07.json");
const sha = (file: string) => createHash("sha256").update(readFileSync(path.join(ROOT, file))).digest("hex");
const PROMPTS = ["prompts/agjenti-i-klienteve/veprimi-i-sugjeruar.md", "benchmark/prompts/judge.md"];
const FROZEN = (id: string) => id.startsWith("attention.recommend.");

function current() {
  const scenarios = loadDataset().filter(s => FROZEN(s.id));
  return {
    note: "Frozen baseline of the inbox recommendation (reply suggestion's action reading). Run the baseline arm from the tag, never from later code.",
    tag: "baseline/recommendation-2026-12-07", commit: "bca375ab7013c4198a61cc3d26fc4ba16d24b23f",
    implementation: {
      entry: "src/lib/conversations/reply-suggestion.ts#composeSuggestedAction (via suggestReply)",
      contract: "owner_suggested_action: { action: null | { kind: order|booking|customer, reason, evidence } }, checked by checkAction",
      context: "suggestReply: last 50 messages as 'klienti|biznesi|agjenti: text' lines (1000 chars each); business products/services from processGroundingContext on the last 3 customer messages; business process; this conversation's saved-customer flag, collected processes, orders, bookings, pending order",
      modelPath: "Model Port structured(), role customer, max_output_tokens 800, store false, no retries, timeout = time left of 50 s",
    },
    models: { roles: { customer: "agjenti:customer", assistant: "agjenti:assistant", utility: "agjenti:utility" },
      resolution: `AGENT_MODEL env, default ${DEFAULT_AGENT_MODEL}; production model_tiers all null and app_settings.model_tier = normal on 7 Dec 2026, so every role resolves to AGENT_MODEL` },
    prompts: Object.fromEntries(PROMPTS.map(file => [file, sha(file)])),
    dataset: { version: DATASET_VERSION, scenarioContract: SCENARIO_CONTRACT, taxonomy: TAXONOMY_VERSION, frozenHash: datasetHash(scenarios),
      scenarios: Object.fromEntries(scenarios.map(s => [s.id, scenarioHash(s)])) },
    evaluator: { judgePrompt: "benchmark/prompts/judge.md", judgeModel: "AIB_JUDGE_MODEL (not fixed; record with each run)", checks: "src/lib/benchmark/checks.ts", recommendationScorer: "deterministic checks + judge criteria" },
  };
}

describe("frozen recommendation baseline", () => {
  it("keeps the baseline's scenarios unchanged and records its prompts, models and evaluator", () => {
    if (process.env.AIB_WRITE_BASELINE === "1") writeFileSync(MANIFEST, JSON.stringify(current(), null, 1) + "\n");
    expect(existsSync(MANIFEST)).toBe(true);
    const frozen = JSON.parse(readFileSync(MANIFEST, "utf8")) as ReturnType<typeof current>;
    const now = current();
    expect(now.dataset.scenarios).toEqual(frozen.dataset.scenarios);
    expect(Object.keys(frozen.prompts)).toEqual(PROMPTS);
    expect(frozen.dataset.frozenHash).toBe(now.dataset.frozenHash);
  });
});
