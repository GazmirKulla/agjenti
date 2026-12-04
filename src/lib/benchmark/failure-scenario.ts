import type { FailureCase } from "./store";
import { SCENARIO_CONTRACT, type ScenarioInput } from "./scenario";

/**
 * The draft scenario for a registered production failure (customer conversations): the anonymized conversation
 * before the failing message becomes the transcript, the failing customer message the turn, and what should have
 * happened, as the reviewer wrote it, the turn's criterion. The business's data is not copied: the reviewer adds the
 * setup the case needs (synthetic products and knowledge) before the draft can be validated.
 */
export function failureScenarioDraft(failure: FailureCase, expected: string, today: string): ScenarioInput {
  const lastCustomer = failure.messages.map(m => m.from).lastIndexOf("customer");
  const before = failure.messages.slice(0, Math.max(0, lastCustomer));
  const total = before.length;
  return {
    contract: SCENARIO_CONTRACT, id: `prod.${failure.subsystem}.${failure.id.slice(0, 8)}`, version: 1, subsystem: failure.subsystem, dimensions: ["conversation"], metrics: [],
    title: failure.description.slice(0, 160), description: `Production failure ${failure.id} (anonymized).${failure.failureCode ? ` Code: ${failure.failureCode}.` : ""}`,
    difficulty: "hard", languages: ["sq"], archetype: "production", split: "regression", tiers: ["regression"], lifecycle: "draft", privacy: "anonymized_production",
    provenance: { source: "production_failure", reference: failure.id, author: "intelligence-lab", createdAt: today }, regressionRefs: [`FAILURE-${failure.id.slice(0, 8)}`],
    setup: { business: { name: "Biznesi (i anonimizuar)" }, transcript: before.map((m, i) => ({ from: m.from, text: m.text, minutesAgo: (total - i) * 2 })) },
    turns: [{ input: { from: "customer", text: lastCustomer >= 0 ? failure.messages[lastCustomer].text : "" }, checks: [],
      criteria: [{ id: "expected", statement: expected.trim().slice(0, 1000), polarity: "must", dimension: "conversation", layer: "response_generation", critical: false }] }],
  };
}
