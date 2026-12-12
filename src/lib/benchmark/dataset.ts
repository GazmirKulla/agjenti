import { conversationalQualityScenarios } from "./datasets/conversational-quality";
import { attentionScenarios } from "./datasets/attention";
import { attentionRecommendScenarios } from "./datasets/attention-recommend";
import { attentionUnderstandScenarios } from "./datasets/attention-understand";
import { attentionAutoScenarios } from "./datasets/attention-auto";
import { attentionFreshnessScenarios } from "./datasets/attention-freshness";
import { datasetHash, parseScenario, type Scenario, type ScenarioInput } from "./scenario";
import type { Lifecycle, Split, Subsystem, Tier } from "./taxonomy";
import { assistantScenarios } from "./datasets/assistant";
import { catalogScenarios } from "./datasets/catalog";
import { customerScenarios } from "./datasets/customer";
import { customerVariantScenarios } from "./datasets/customer-variants";
import { customerOrderStatusScenarios } from "./datasets/customer-order-status";
import { customerReferenceScenarios } from "./datasets/customer-references";
import { crossScenarios } from "./datasets/cross";
import { discoveryScenarios } from "./datasets/discovery";
import { followUpScenarios } from "./datasets/follow-up";
import { knowledgeScenarios } from "./datasets/knowledge";
import { learningScenarios } from "./datasets/learning";
import { workflowScenarios } from "./datasets/workflow";

/**
 * The versioned benchmark dataset kept in the repository: every split except the held-out one, which lives outside
 * it (see benchmark/heldout.ts) so prompt work cannot read its cases. Bump DATASET_VERSION when scenarios are
 * added, removed or changed; the dataset hash tells like-for-like runs apart regardless.
 */
export const DATASET_VERSION = "aib-dataset-2026.12.12.1";

const sources: ScenarioInput[][] = [customerScenarios, customerVariantScenarios, assistantScenarios, knowledgeScenarios, discoveryScenarios,
  workflowScenarios, learningScenarios, catalogScenarios, crossScenarios, followUpScenarios, attentionScenarios, conversationalQualityScenarios,
  attentionRecommendScenarios, attentionUnderstandScenarios, customerOrderStatusScenarios, attentionAutoScenarios,
  attentionFreshnessScenarios, customerReferenceScenarios];

let cached: Scenario[] | null = null;
/** Every repository scenario, parsed; throws on an invalid scenario or a duplicate id. */
export function loadDataset(): Scenario[] {
  if (cached) return cached;
  const scenarios = sources.flat().map(parseScenario);
  const ids = new Set<string>();
  for (const scenario of scenarios) {
    if (ids.has(scenario.id)) throw new Error(`duplicate scenario id ${scenario.id}`);
    if (scenario.split === "heldout") throw new Error(`held-out scenario ${scenario.id} must not be in the repository`);
    ids.add(scenario.id);
  }
  return cached = scenarios;
}

export type ScenarioFilter = { splits?: Split[]; subsystems?: Subsystem[]; tiers?: Tier[]; ids?: string[]; lifecycles?: Lifecycle[] };
export function selectScenarios(all: readonly Scenario[], filter: ScenarioFilter): Scenario[] {
  return all.filter(s => (!filter.ids?.length || filter.ids.includes(s.id)) && (!filter.splits?.length || filter.splits.includes(s.split))
    && (!filter.subsystems?.length || filter.subsystems.includes(s.subsystem)) && (!filter.tiers?.length || s.tiers.some(t => filter.tiers!.includes(t)))
    && (!filter.lifecycles?.length || filter.lifecycles.includes(s.lifecycle)) && s.lifecycle !== "deprecated");
}

export function datasetSummary(scenarios = loadDataset()) {
  return { version: DATASET_VERSION, hash: datasetHash(scenarios), count: scenarios.length };
}
