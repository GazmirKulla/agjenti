/**
 * Why the model's reading of a customer message did not complete. Kept apart from interpret.ts
 * (and its OpenAI client) so the queue and Chat Lab can recognise it without loading the model code.
 */
export type ReadingFailureReason = "budget" | "configuration" | "incomplete" | "invalid_output" | "provider";

export class InterpretationUnavailable extends Error {
  /** field: for invalid_output, the contract field that failed, without list positions ("commands.waitId"). */
  constructor(readonly reason: ReadingFailureReason, readonly field?: string) {
    super("Interpretimi nuk u përfundua. Progresi i ruajtur nuk ndryshoi.");
  }
}

/** "commands.5.waitId" -> "commands.waitId": the same field fails under one code, whatever its position. */
export function contractField(path: unknown): string | undefined {
  if (typeof path !== "string") return undefined;
  const field = path.split(".").filter(part => part && !/^\d+$/.test(part)).join(".");
  return /^[A-Za-z0-9_.]{1,60}$/.test(field) ? field : undefined;
}

/** The recorded code of a failed reading: "reading:provider", "reading.commands.waitId:invalid_output"; null for other errors. */
export function readingFailureCode(error: unknown): string | null {
  if (!(error instanceof InterpretationUnavailable)) return null;
  return `${error.field ? `reading.${error.field}` : "reading"}:${error.reason}`;
}

/**
 * Why a reply to the customer was not produced. The message stays the code that Chat Lab and the tests know.
 * Refused codes are replies the model wrote and the server could not accept: one more composition may succeed.
 */
export type ReplyFailureCode = "reply_unavailable" | "reply_incomplete" | "reply_provider" | "invalid_reply_output" | "invalid_reply_targets" | "invalid_live_slot" | "invalid_catalog_slot" | "empty_process_reply" | "unsupported_claim";
const refusedCodes: ReadonlySet<ReplyFailureCode> = new Set(["invalid_reply_output", "invalid_reply_targets", "invalid_live_slot", "invalid_catalog_slot", "empty_process_reply", "unsupported_claim"]);

export class ReplyUnavailable extends Error {
  /** field: for invalid_reply_targets, the first part of the contract path that failed ("prompts", "answer");
   * for invalid_live_slot, what was wrong with the slot ("unknown_fact"). */
  constructor(readonly code: ReplyFailureCode, readonly field?: string) {
    super(code);
  }
  get refused() { return refusedCodes.has(this.code); }
}

/** The recorded code of a failed reply: "reply:empty_process_reply", "reply.prompts:invalid_reply_targets"; null for other errors. */
export function replyFailureCode(error: unknown): string | null {
  if (!(error instanceof ReplyUnavailable)) return null;
  return `${error.field ? `reply.${error.field}` : "reply"}:${error.code}`;
}

/** The recorded code of a failed turn's model stage, reading or reply; null when neither failed. */
export function modelFailureCode(error: unknown): string | null {
  return readingFailureCode(error) ?? replyFailureCode(error);
}
