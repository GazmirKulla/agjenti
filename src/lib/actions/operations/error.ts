/**
 * Why a controlled check stopped a change, as a code: the input was not valid, the data changed meanwhile,
 * no access, the record is gone, a limit was reached, a service was unavailable, or another check failed.
 */
export type FailureCode = "invalid_input" | "stale" | "unauthorized" | "not_found" | "limit" | "unavailable" | "check_failed";

/** An actionable, public message; infrastructure errors stay private. */
export class OperationError extends Error {
  /**
   * Set only where the code knows a business rule refused the change before anything was written (e.g. a catalog the
   * business manages outside): an expected refusal, neutral in Agent Health. A code, never text; not enumerable, so
   * no response or log that serializes the error changes.
   */
  declare readonly restriction?: string;
  constructor(message: string, public code: FailureCode = "check_failed", options?: { restriction?: string }) {
    super(message);
    if (options?.restriction) Object.defineProperty(this, "restriction", { value: options.restriction, enumerable: false });
  }
  /** The code Shëndeti i Agjentit records for this failure. */
  get failure() { return this.code; }
}
