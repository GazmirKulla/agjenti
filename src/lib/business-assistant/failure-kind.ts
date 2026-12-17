import { outcomeOf } from "@/lib/actions/operations/outcome";
import { failureCode } from "@/lib/tracking/failure";
import { controlledReasons } from "@/lib/tracking/labels";
import { stageOf } from "./failure-stage";
import { OperationError } from "@/lib/actions/operations/error";

/**
 * What kind of failure ended an Assistant turn, set by the code that threw it (never read from a message or an HTTP
 * status), so Shëndeti i Agjentit can tell them apart:
 * - restriction: a server rule of the business refused the request (a module not in its package, a catalog managed
 *   outside, a permission, a platform limit). Expected; the owner was told why. Neutral only when nothing changed.
 * - model_contract: the model's output broke the action contract and the repairs ran out, or could not be read.
 * - provider: the model call failed or did not complete (an HTTP status, a timeout, an incomplete response).
 * - infrastructure: anything else on our side (a read, storage, configuration).
 */
export const ASSISTANT_FAILURE_KINDS = ["restriction", "model_contract", "provider", "infrastructure"] as const;
export type AssistantFailureKind = (typeof ASSISTANT_FAILURE_KINDS)[number];
const KEY = "assistantFailureKind";

/** Marks an error with its kind and an optional code (letters, digits, _ . : -). The first, innermost mark wins. */
export function withFailureKind<E>(error: E, kind: AssistantFailureKind, detail?: string): E {
  // A frozen or sealed error is left as it is: marking must never replace the error being thrown.
  if (error && typeof error === "object" && Object.isExtensible(error) && !(KEY in error))
    Object.defineProperty(error, KEY, { value: { kind, ...(detail ? { detail: detail.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60) } : {}) }, enumerable: false, configurable: true });
  return error;
}
export function failureKindOf(error: unknown): { kind: AssistantFailureKind; detail?: string } | undefined {
  const value = error && typeof error === "object" ? (error as Record<string, unknown>)[KEY] as { kind?: unknown } | undefined : undefined;
  return value && (ASSISTANT_FAILURE_KINDS as readonly unknown[]).includes(value.kind) ? value as { kind: AssistantFailureKind; detail?: string } : undefined;
}

/**
 * A business restriction that changed nothing: neutral in Agent Health. Two conditions, both required:
 * - the throw site said it is a restriction: withFailureKind(…, "restriction") or OperationError's `restriction`. An
 *   error code alone never is: "check_failed" is OperationError's default and also covers invalid model input and
 *   failed reads or writes, and "unauthorized" also covers a failed membership read;
 * - the server knows nothing was written: the turn reached no step that could change data, or the throw site marked
 *   the outcome failed (refused before writing). An uncertain outcome, or a possible effect without that mark, never is.
 */
export function isHarmlessRestriction(error: unknown, effectPossible: boolean): boolean {
  const known = outcomeOf(error);
  if (known === "uncertain" || (effectPossible && known !== "failed")) return false;
  const marked = failureKindOf(error);
  if (marked) return marked.kind === "restriction";
  return error instanceof OperationError && typeof error.restriction === "string";
}

/** A failure of the model call itself: the provider's code (provider_503, timeout) makes it provider, else infrastructure. */
export function callFailureKind(error: unknown): { kind: AssistantFailureKind; detail: string } {
  const code = failureCode(error);
  return { kind: code === "timeout" || code.startsWith("provider_") ? "provider" : "infrastructure", detail: code };
}

/**
 * How a failed Assistant turn is recorded (assistant.turn): refused (neutral) for a business restriction that changed
 * nothing; otherwise read_failed when the turn only read, interrupted after a possible change. The reason keeps the
 * kind the throw site marked (model_contract:…, provider:…, infrastructure:…); an unmarked error keeps today's code.
 */
export function turnFailureEvent(error: unknown, readOnly: boolean, fallbackStage: string): { point: "refused" | "read_failed" | "interrupted"; reason: string } {
  const code = failureCode(error);
  const restricted = isHarmlessRestriction(error, !readOnly);
  const kind = failureKindOf(error);
  const reason = restricted ? kind?.detail ?? restrictionCode(error) ?? code
    : kind ? `${kind.kind}:${kind.detail ?? code}`
    : controlledReasons.has(code) ? code : `${stageOf(error) ?? fallbackStage}:${code}`;
  return { point: restricted ? "refused" : readOnly ? "read_failed" : "interrupted", reason: reason.slice(0, 80) };
}

/** The restriction's own code where the throw site gave one (OperationError), else undefined. */
export const restrictionCode = (error: unknown) =>
  error instanceof OperationError && typeof error.restriction === "string" && /^[a-z_]{2,40}$/.test(error.restriction) ? error.restriction : undefined;
