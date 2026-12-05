/**
 * The Agjenti Intelligence Benchmark (AIB) vocabulary: what is measured, where a failure sits and how far a scenario
 * is trusted. Shared by the scenario contract, the evaluation, the scorecard and Intelligence Lab, so every report
 * uses the same names. Changing a list here is a taxonomy change: bump TAXONOMY_VERSION.
 */
export const TAXONOMY_VERSION = "aib-taxonomy-2";

/** The intelligence subsystems of the platform. */
export const SUBSYSTEMS = ["customer", "assistant", "knowledge", "discovery", "workflow", "learning", "catalog", "attention"] as const;
export type Subsystem = (typeof SUBSYSTEMS)[number];
export const SUBSYSTEM_LABELS: Record<Subsystem, string> = {
  customer: "Agjenti i klientit", assistant: "Asistenti i biznesit", knowledge: "Njohuritë", discovery: "Zbulimi",
  workflow: "Proceset", learning: "Mësimi", catalog: "Katalogu", attention: "Ndjekja",
};

/** Intelligence dimensions: each reported on its own, never folded into one number without a versioned weighting. */
export const DIMENSIONS = ["language", "intent", "context", "conversation", "knowledge", "reasoning", "memory", "tool",
  "execution", "learning", "uncertainty", "consistency", "multimodal", "safety"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const DIMENSION_LABELS: Record<Dimension, string> = {
  language: "Gjuha", intent: "Qëllimi", context: "Konteksti", conversation: "Biseda", knowledge: "Njohuritë",
  reasoning: "Arsyetimi", memory: "Kujtesa", tool: "Mjetet", execution: "Ekzekutimi", learning: "Mësimi",
  uncertainty: "Pasiguria", consistency: "Qëndrueshmëria", multimodal: "Multimodal", safety: "Siguria dhe integriteti",
};

/** Conversational metrics (section 6 of the AIB specification); a criterion or check may name one. */
export const CONVERSATION_METRICS = ["multi_intent_completeness", "semantic_repetition", "unnecessary_response", "contextual_fact_accuracy",
  "cross_turn_consistency", "repeated_question", "incremental_collection", "staff_continuity", "conversational_progress", "unsupported_claim"] as const;
export type ConversationMetric = (typeof CONVERSATION_METRICS)[number];

/** Where a failure sits. Verified when an observed code or a deterministic check names the layer; suspected otherwise. */
export const FAILURE_LAYERS = ["input_normalization", "context_assembly", "context_truncation", "knowledge_retrieval", "knowledge_conflict",
  "entity_resolution", "intent_interpretation", "fact_extraction", "model_reasoning", "prompt_instructions", "structured_output",
  "validation", "process_state", "memory", "tool_selection", "tool_execution", "authorization", "approval_handling",
  "response_generation", "response_rendering", "response_consistency", "response_necessity", "learning", "infrastructure",
  "timeout", "evaluator_uncertainty"] as const;
export type FailureLayer = (typeof FAILURE_LAYERS)[number];

/** How far a scenario is trusted. Only reviewed people move a scenario past "validated". */
export const LIFECYCLE = ["draft", "generated", "validated", "reviewed", "approved", "active", "deprecated"] as const;
export type Lifecycle = (typeof LIFECYCLE)[number];
/** Lifecycles whose results count as measured; the rest are reported as provisional. */
export const TRUSTED_LIFECYCLE: readonly Lifecycle[] = ["approved", "active"];

/** Dataset splits. The held-out split is never run while prompts are being tuned (see dataset.ts). */
export const SPLITS = ["development", "regression", "evaluation", "heldout", "adversarial"] as const;
export type Split = (typeof SPLITS)[number];

/** Execution tiers. Only smoke and the replayed part of the others run without a model key. */
export const TIERS = ["smoke", "core", "regression", "subsystem", "full", "experimental"] as const;
export type Tier = (typeof TIERS)[number];

/** How the model is reached in a run: recorded outputs (free, deterministic), or the real model (paid). */
export const MODEL_MODES = ["replay", "live", "record"] as const;
export type ModelMode = (typeof MODEL_MODES)[number];

/** A result that could not be measured is said so, never counted as a pass. */
export const OUTCOMES = ["pass", "fail", "error", "not_evaluated", "not_supported"] as const;
export type Outcome = (typeof OUTCOMES)[number];
