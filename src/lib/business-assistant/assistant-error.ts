import type { PublicationReadiness } from "@/lib/workflows/visual/publication-types";

/**
 * Which part of the proposal contract (model.ts) a refused proposal broke: a code, the field, and for a length or a
 * count the actual value and the limit. Numbers and codes only, never the text, so it can go back to the model as the
 * repair diagnostic and into telemetry. A refusal carries one per broken field, in the contract's field order.
 */
export type ContractIssue = { code: string; field: string; actual?: number; limit?: number };

/** The Assistant refused, with a message for the owner. */
export class AssistantError extends Error {
  constructor(message: string, public publication?: PublicationReadiness, public contract?: ContractIssue[]) { super(message); }
  /** The code Shëndeti i Agjentit records: the Assistant refused with a message for the owner. */
  readonly failure: string = "assistant_refusal";
}
