import type { Diagnosis, TurnResult } from "./observation";
import type { FailureLayer } from "./taxonomy";

/** Where each layer lives in the code, for a failure report. Kept with the taxonomy; a moved file is a stale reference. */
export const LAYER_CODE: Partial<Record<FailureLayer, string[]>> = {
  context_assembly: ["src/lib/orchestration/conversation.ts", "src/lib/conversations/inbox-history.ts", "src/lib/orchestration/transition.ts#carryRequestBoundary"],
  context_truncation: ["src/lib/orchestration/interpret.ts (history.slice)", "src/lib/orchestration/respond.ts (history.slice)"],
  knowledge_retrieval: ["src/lib/agents/business-grounding.ts", "src/lib/catalogs/retrieval.ts"],
  knowledge_conflict: ["src/lib/knowledge/proposal-compare.ts", "src/lib/knowledge/write-check.ts"],
  entity_resolution: ["src/lib/orchestration/interpret.ts", "src/lib/orchestration/run-turn.ts"],
  intent_interpretation: ["src/lib/orchestration/interpret.ts", "prompts/kuptimi-i-mesazhit.md"],
  fact_extraction: ["src/lib/orchestration/interpret.ts", "src/lib/orchestration/observation-contract.ts"],
  structured_output: ["src/lib/orchestration/observation-contract.ts", "src/lib/orchestration/reply-contract.ts"],
  validation: ["src/lib/orchestration/transition.ts"],
  process_state: ["src/lib/orchestration/transition.ts", "src/lib/orchestration/run-turn.ts"],
  memory: ["src/lib/orchestration/conversation.ts (profileMemory)", "src/lib/orchestration/transition.ts#requestMessages"],
  approval_handling: ["src/lib/orchestration/transition.ts (approve/decline)", "src/lib/orchestration/review-summary.ts"],
  authorization: ["src/lib/runtime/execution-context.ts", "src/lib/capabilities/enforcement.ts"],
  response_generation: ["src/lib/orchestration/respond.ts", "prompts/agjenti-i-klienteve/pergjigja-ndaj-klientit.md"],
  response_rendering: ["src/lib/orchestration/catalog-presentation.ts", "src/lib/knowledge/live-facts.ts"],
  response_necessity: ["src/lib/orchestration/knowledge-gap.ts", "src/lib/orchestration/respond.ts"],
  response_consistency: ["src/lib/orchestration/respond.ts"],
  prompt_instructions: ["prompts/"],
  learning: ["src/lib/conversation-training/analysis.ts"],
  tool_selection: ["src/lib/orchestration/turn-domains.ts"],
  tool_execution: ["src/lib/orchestration/run-turn.ts"],
};

/**
 * The diagnoses of one attempt. An observed error and a failed deterministic check name their layer: verified.
 * A judged failure names the layer the criterion expects: suspected, never blamed on the model by default.
 */
export function diagnose(turns: readonly TurnResult[]): Diagnosis[] {
  const found: Diagnosis[] = [];
  for (const turn of turns) {
    const error = turn.observation.error;
    if (error) found.push({ layer: error.layer, status: error.verified ? "verified" : "suspected", reason: error.code, turn: turn.index, codeRefs: LAYER_CODE[error.layer] ?? [] });
    for (const requirement of turn.requirements) {
      if (requirement.outcome !== "fail") continue;
      found.push({ layer: requirement.layer, status: requirement.by === "deterministic" ? "verified" : "suspected", reason: requirement.explanation ?? requirement.evidence ?? requirement.id,
        requirementId: requirement.id, turn: turn.index, codeRefs: LAYER_CODE[requirement.layer] ?? [] });
    }
  }
  return found;
}
