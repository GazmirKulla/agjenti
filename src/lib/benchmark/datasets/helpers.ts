import { SCENARIO_CONTRACT, type ScenarioInput } from "../scenario";

/**
 * Authoring helpers for repository scenarios. Recorded model answers ("replay") are labelled data, like the unit
 * tests' semantic fixtures: they stand for a correct reading so the free tier can check the server path. Ids the
 * code makes at run time are written as request references ("{{req:path}}", resolved by the benchmark transport).
 */
export const PRODUCT_FIELD = "{{req:input.context.processes.0.fields.0.id}}";
export const FIRST_PROMPT = "{{req:text.format.schema.properties.prompts.required.0}}";
export const REVISION = "{{req:input.context.revision}}";
export const FOCUS = "{{req:input.context.focusId}}";
/** The wait of an order's checkout (the second instance of a one-product order): its review for approval. */
export const CHECKOUT_WAIT = "{{req:input.context.instances.1.pending.id}}";

/** One turn as a scenario writes it. */
export type Turn = ScenarioInput["turns"][number];

type Base = Omit<ScenarioInput, "contract" | "version" | "privacy" | "provenance" | "lifecycle"> & Partial<Pick<ScenarioInput, "version" | "lifecycle" | "privacy" | "provenance">>;
export function scenario(base: Base): ScenarioInput {
  return { contract: SCENARIO_CONTRACT, version: 1, lifecycle: "validated", privacy: "synthetic",
    provenance: { source: "curated", author: "aib", createdAt: "2026-12-04" }, ...base };
}

type Command = Record<string, unknown>;
export const observation = (commands: Command[] = [], extra: Record<string, unknown> = {}) =>
  ({ format: "process_observation", output: { revision: REVISION, needsClarification: false, commands, ...extra } });
export const reply = (answer: string, prompt?: string, extra: Record<string, unknown> = {}) =>
  ({ format: "process_reply", output: { answer, prompts: prompt ? { [FIRST_PROMPT]: prompt } : {}, reviewLabels: {}, unanswered: null, morePhotos: null, ...extra } });
export const startOrder = (productId: string, evidence: string, productEvidence: string, initialFacts: { fieldId: string; value: unknown; evidence: string }[] = []) =>
  ({ kind: "start", definitionId: "auto_order", versionId: "v1", evidence, initialFacts: [{ fieldId: PRODUCT_FIELD, value: productId, evidence: productEvidence }, ...initialFacts] });
export const facts = (values: { fieldId: string; value: unknown; evidence: string }[], instanceId = FOCUS) => ({ kind: "facts", instanceId, values });
