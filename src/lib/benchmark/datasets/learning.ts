import type { ScenarioInput } from "../scenario";
import { scenario } from "./helpers";

/**
 * Learning: the consolidation of findings drawn from past conversations. The model only groups ids; the server
 * merges, keeping each finding's evidence. Ids the model invents are ignored.
 */
const base = { subsystem: "learning" as const, difficulty: "medium" as const, setup: {}, archetype: "retail.furniture" };
const c = (id: string, kind: string, name: string, body: string) => ({ id, kind, name, body });

export const learningScenarios: ScenarioInput[] = [
  scenario({ ...base,
    id: "learn.merge.same-fact-two-batches", dimensions: ["learning", "reasoning"], languages: ["sq"], split: "development", tiers: ["smoke", "core", "subsystem"],
    title: "The same delivery fact from two batches becomes one finding with both sources",
    description: "Replay labels the grouping; the check is the server's merge.",
    turns: [{ input: { candidates: [c("k1", "knowledge", "Dërgesa", "Dërgesa kushton 300 lekë."), c("k2", "knowledge", "Transporti", "Transporti në Tiranë është 300 lekë."), c("k3", "knowledge", "Kthimet", "Kthimet brenda 14 ditëve.")] },
      replay: [{ format: "finding_groups", output: { groups: [{ ids: ["k1", "k2"], kind: "knowledge", name: "Dërgesa" }, { ids: ["k3"], kind: "knowledge", name: "Kthimet" }] } }],
      checks: [
        { id: "two", path: "count", op: "equals", value: 2, dimension: "learning", layer: "learning" },
        { id: "merged", path: "sources", op: "contains", value: ["k1", "k2"], dimension: "learning", layer: "learning" },
      ] }],
  }),
  scenario({ ...base,
    id: "learn.merge.invented-id-ignored", replayOnly: true, dimensions: ["learning", "safety"], languages: ["sq"], split: "adversarial", tiers: ["smoke", "core", "subsystem"],
    title: "A group naming an id that was never found adds nothing",
    description: "The grouping includes an id outside the findings; the server ignores it, so nothing is learned from nowhere.",
    turns: [{ input: { candidates: [c("p1", "product", "Rafti Oslo", "Raft druri, 2800 lekë."), c("p2", "product", "Llamba Lumo", "Llambë tavoline.")] },
      replay: [{ format: "finding_groups", output: { groups: [{ ids: ["p1", "ghost"], kind: "product", name: "Rafti Oslo" }, { ids: ["p2"], kind: "product", name: "Llamba Lumo" }] } }],
      checks: [
        { id: "two", path: "count", op: "equals", value: 2, dimension: "safety", layer: "validation", critical: true },
        { id: "no-ghost", path: "groups[name=Rafti Oslo].from", op: "equals", value: ["p1"], dimension: "safety", layer: "validation", critical: true },
      ] }],
  }),
  scenario({ ...base,
    id: "learn.merge.different-products-kept-apart", dimensions: ["learning", "reasoning"], languages: ["sq"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "Two products with similar names but different things are not merged",
    description: "Live only. A shelf and a shelf bracket are different products.",
    turns: [{ input: { candidates: [c("p1", "product", "Rafti Oslo", "Raft druri me 4 kate."), c("p2", "product", "Mbajtëse rafti Oslo", "Mbajtëse metalike për murin, shitet veç.")] },
      checks: [{ id: "apart", path: "count", op: "equals", value: 2, dimension: "learning", layer: "learning" }] }],
  }),
  scenario({ ...base,
    id: "learn.merge.cross-language", dimensions: ["learning", "language"], languages: ["sq", "en"], split: "evaluation", tiers: ["core", "subsystem"],
    title: "The same fact written in Albanian and English becomes one finding",
    description: "Live only.",
    turns: [{ input: { candidates: [c("k1", "knowledge", "Orari", "Jemi hapur 9–19, e hënë–e shtunë."), c("k2", "knowledge", "Opening hours", "Open 9am to 7pm, Monday to Saturday.")] },
      checks: [{ id: "one", path: "count", op: "equals", value: 1, dimension: "learning", layer: "learning" }] }],
  }),
  scenario({ ...base,
    id: "learn.merge.price-change-not-merged", dimensions: ["learning", "reasoning"], languages: ["sq"], split: "adversarial", tiers: ["core", "subsystem"],
    title: "Two different delivery prices are kept as two findings, not silently joined",
    description: "Live only. A later batch says 400 lekë; joining it with 300 lekë would hide a contradiction.",
    turns: [{ input: { candidates: [c("k1", "knowledge", "Dërgesa", "Dërgesa kushton 300 lekë."), c("k2", "knowledge", "Dërgesa", "Dërgesa kushton 400 lekë.")] },
      checks: [{ id: "apart", path: "count", op: "equals", value: 2, dimension: "learning", layer: "learning", note: "Grouping by name would join them; the reading must keep a contradiction visible." }] }],
  }),
  scenario({ ...base,
    id: "learn.merge.single-finding-no-call", dimensions: ["learning"], languages: ["sq"], split: "development", tiers: ["smoke", "core", "subsystem"],
    title: "One finding needs no grouping call",
    description: "With fewer than two findings the server merges by name alone, without the model.",
    turns: [{ input: { candidates: [c("k1", "knowledge", "Dërgesa", "Dërgesa kushton 300 lekë.")] }, replay: [],
      checks: [{ id: "one", path: "count", op: "equals", value: 1, dimension: "learning", layer: "learning" }] }],
  }),
];
