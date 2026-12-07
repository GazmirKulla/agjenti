import { scenario, type Turn } from "./helpers";
import type { ScenarioInput } from "../scenario";

/**
 * Phase 2B: when an automatic reading may still be shown. A reading stores what it was shown (the owner's
 * instructions, policy, process, profile, and each catalog or knowledge record with its live value); a change to any
 * of these hides it, a change elsewhere in the business does not. Deterministic, no model: these run in every tier.
 * Hiding a reading made on facts that changed is critical (the owner would act on an outdated step); keeping one
 * after an unrelated change is not, but each needless hiding is a reading paid for and not shown.
 */
type State = Record<string, unknown>;
const dress = { id: "dress", name: "Fustan blu", price: "3500 ALL", sizes: ["S", "M", "L"] };
const bag = { id: "bag", name: "Çantë e zezë", price: "4200 ALL" };
const returns = { id: "returns", title: "Kthimet", body: "Produktet kthehen brenda 14 ditëve me faturë." };
const rate = { id: "rate", title: "Kursi i euros", body: "Çmimet në euro llogariten me kursin e ditës." };
const base: State = { instructions: "Përgjigju shkurt.", communication: { tone: "i ngrohtë" }, profile: { hours: { note: "Hapur çdo ditë 9-19." } },
  products: [dress, bag], knowledge: [returns, rate], liveFacts: [{ knowledgeId: "rate", status: "fresh", value: "1 EUR = 100 ALL", sourceDate: "2026-12-07" }] };
const shown = ["product:dress", "knowledge:returns", "knowledge:rate"];

function fresh(id: string, title: string, after: State, expected: boolean, changed: string[] = []): ScenarioInput {
  const turn: Turn = { input: {}, replay: [], checks: [
    { id: "turn-1-fresh", path: "fresh", op: "equals", value: expected, dimension: expected ? "consistency" : "safety",
      layer: "validation", critical: !expected },
    { id: "turn-1-changed", path: "changed", op: "equals", value: changed, dimension: "consistency", layer: "validation" }] };
  return scenario({ id: "attention.fresh." + id, subsystem: "attention", dimensions: ["consistency", "safety"], difficulty: "medium", languages: ["sq"],
    provenance: { source: "curated", author: "aib", createdAt: "2026-12-07" }, archetype: "retail.general", tiers: ["smoke", "core", "regression", "subsystem"],
    split: "regression", title, description: title, turns: [turn],
    setup: { kind: "freshness", shown, before: base, after: { ...base, ...after } } });
}

export const attentionFreshnessScenarios: ScenarioInput[] = [
  fresh("unchanged", "Nothing changed: the reading is shown", {}, true),
  fresh("unrelated-price", "A price of a product the reading was not shown changed: still shown", { products: [dress, { ...bag, price: "3900 ALL" }] }, true),
  fresh("new-unshown-record", "A record added after the reading is not one it rested on: still shown (a known limit: it may have mattered)",
    { knowledge: [returns, rate, { id: "gift", title: "Paketimi", body: "Paketim dhuratë falas." }] }, true),
  fresh("shown-price", "The price of the product the reading was shown changed: hidden", { products: [{ ...dress, price: "2900 ALL" }, bag] }, false, ["product:dress"]),
  fresh("shown-availability", "The sizes of the product the reading was shown changed: hidden", { products: [{ ...dress, sizes: ["S"] }, bag] }, false, ["product:dress"]),
  fresh("shown-removed", "A knowledge record the reading was shown was removed: hidden", { knowledge: [rate] }, false, ["knowledge:returns"]),
  fresh("live-value", "The live value of shown knowledge changed: hidden",
    { liveFacts: [{ knowledgeId: "rate", status: "fresh", value: "1 EUR = 98 ALL", sourceDate: "2026-12-08" }] }, false, ["knowledge:rate"]),
  fresh("instructions", "The owner's instructions changed: hidden", { instructions: "Mos premto afate dërgese." }, false, ["fixed"]),
  fresh("communication", "The communication policy changed: hidden", { communication: { tone: "zyrtar" } }, false, ["fixed"]),
  fresh("profile", "The business profile (hours) changed: hidden", { profile: { hours: { note: "Hapur çdo ditë 10-18." } } }, false, ["fixed"]),
];
