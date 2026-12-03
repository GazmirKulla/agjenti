import type { PublicationReadiness } from "@/lib/workflows/visual/publication-types";

/** The Assistant refused, with a message for the owner. */
export class AssistantError extends Error {
  constructor(message: string, public publication?: PublicationReadiness) { super(message); }
  /** The code Shëndeti i Agjentit records: the Assistant refused with a message for the owner. */
  readonly failure: string = "assistant_refusal";
}
