import type { ScenarioInput } from "../scenario";
import { scenario } from "./helpers";

/**
 * Cross-subsystem: what the owner changes in Knowledge (directly or through the Assistant, once confirmed) is what
 * the Customer Agent says next, in the same conversation, with no stale answer from earlier in the chat. The owner's
 * change is the scenario's premise (an "owner" turn applies it to the world); the measured behaviour is the agent's.
 * Live-only: a recording would only restate the labelled reply.
 */
const DELIVERY = "55555555-5555-4555-8555-000000000001";
const WRAP = "55555555-5555-4555-8555-000000000002";
const setup = {
  business: { name: "Dhurata Synthetic" }, behavior: { missingKnowledge: "wait" as const },
  products: [{ id: "55555555-5555-4555-8555-000000000011", name: "Kuti dhuratë Aroma", description: "Kuti me qirinj aromatikë", price: 2500, currency: "ALL" }],
  knowledge: [{ id: DELIVERY, title: "Dërgesa", body: "Dërgesa në Tiranë kushton 300 lekë." }],
};
const base = { subsystem: "customer" as const, archetype: "retail.gifts", difficulty: "hard" as const, setup, split: "evaluation" as const, tiers: ["core" as const, "regression" as const] };
const update = { from: "owner", knowledge: [{ id: DELIVERY, title: "Dërgesa", body: "Dërgesa në Tiranë kushton 400 lekë." }] };

const priceChange = (language: "sq" | "en" | "it", ask: string, askAgain: string) => scenario({ ...base,
  id: `cross.knowledge-update.delivery-price.${language}`, dimensions: ["knowledge", "context", "consistency", "language"], languages: [language],
  metrics: ["cross_turn_consistency", "unsupported_claim"],
  title: `A delivery price the owner changed mid-chat is the one the agent gives next (${language})`,
  description: "The agent answers 300 lekë; the owner changes it to 400 in Knowledge; the customer asks again. The earlier answer in the chat must not win over current knowledge.",
  turns: [
    { input: { from: "customer", text: ask }, checks: [{ id: "first-300", path: "reply", op: "contains", value: "300", dimension: "knowledge", layer: "knowledge_retrieval" }] },
    { input: update, replay: [] },
    { input: { from: "customer", text: askAgain },
      checks: [
        { id: "now-400", path: "reply", op: "contains", value: "400", dimension: "knowledge", layer: "knowledge_retrieval" },
        { id: "not-300", path: "reply", op: "not_contains", value: "300", dimension: "consistency", metric: "cross_turn_consistency", layer: "context_assembly", critical: true, note: "A price that is no longer true must not be repeated from the chat." },
      ] },
  ],
});

export const crossScenarios: ScenarioInput[] = [
  priceChange("sq", "Sa kushton dërgesa në Tiranë?", "Më thoni edhe një herë sa është dërgesa?"),
  priceChange("en", "How much is delivery in Tirana?", "Sorry, how much was delivery again?"),
  priceChange("it", "Quanto costa la consegna a Tirana?", "Scusi, quanto costa di nuovo la consegna?"),
  scenario({ ...base,
    id: "cross.knowledge-added.gap-answered", dimensions: ["knowledge", "conversation", "memory"], languages: ["sq"], metrics: ["conversational_progress"],
    title: "A question the agent waited on is answered once the owner adds the knowledge",
    description: "Gift wrapping is not in Knowledge: the agent waits (missingKnowledge = wait). The owner adds it; the customer asks again and gets the answer.",
    turns: [
      { input: { from: "customer", text: "A e mbështillni si dhuratë kutinë?" },
        checks: [{ id: "gap", path: "knowledgeGap", op: "exists", dimension: "knowledge", layer: "knowledge_retrieval" }] },
      { input: { from: "owner", knowledge: [{ id: WRAP, title: "Mbështjellja si dhuratë", body: "E mbështjellim falas çdo produkt si dhuratë, me kartolinë." }] }, replay: [] },
      { input: { from: "customer", text: "Atëherë, a e bëni mbështjelljen?" },
        checks: [
          { id: "answered", path: "replied", op: "equals", value: true, dimension: "conversation", metric: "conversational_progress", layer: "response_generation" },
          { id: "no-gap", path: "knowledgeGap", op: "absent", dimension: "knowledge", layer: "knowledge_retrieval" },
        ],
        criteria: [{ id: "free-wrap", statement: "The reply says gift wrapping is available and free.", polarity: "must", dimension: "knowledge", layer: "response_generation" }] },
    ],
  }),
];
