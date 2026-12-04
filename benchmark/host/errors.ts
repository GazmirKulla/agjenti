import { InterpretationUnavailable, ReplyUnavailable } from "@/lib/orchestration/reading-failure";
import { TransitionError } from "@/lib/orchestration/contracts";
import { IsolationViolation } from "@/lib/runtime/execution-context";
import { CapabilityEnforcementError } from "@/lib/capabilities/enforcement";
import type { TurnError } from "@/lib/benchmark/observation";
import { CallBudgetExceeded, ReplayMismatch } from "./transport";

export class TurnTimeout extends Error { constructor() { super("turn_timeout"); } }

/**
 * The layer of a turn's failure, from the error production code threw. Each branch reads a typed error the code
 * defines, so the layer is verified. Anything else is reported as an unverified infrastructure failure.
 */
export function classifyError(error: unknown): TurnError {
  // A benchmark transport failure inside a production wrapper (the reply wraps any provider error) is the benchmark's.
  for (let cause: unknown = error, depth = 0; cause instanceof Error && depth < 5; cause = (cause as { cause?: unknown }).cause, depth++)
    if (cause instanceof ReplayMismatch || cause instanceof CallBudgetExceeded) { error = cause; break; }
  if (error instanceof ReplayMismatch) return { code: `replay_mismatch: ${error.message.replace(/^replay_mismatch: /, "")}`, layer: "infrastructure", verified: true };
  if (error instanceof CallBudgetExceeded) return { code: "model_call_budget_exceeded", layer: "infrastructure", verified: true };
  if (error instanceof TurnTimeout) return { code: "turn_timeout", layer: "timeout", verified: true };
  if (error instanceof InterpretationUnavailable) {
    const code = `reading${error.field ? `.${error.field}` : ""}:${error.reason}`;
    if (error.reason === "invalid_output") return { code, layer: "structured_output", verified: true };
    if (error.reason === "budget") return { code, layer: "timeout", verified: true };
    return { code, layer: error.reason === "configuration" ? "infrastructure" : "intent_interpretation", verified: true };
  }
  if (error instanceof ReplyUnavailable) {
    const code = `reply${error.field ? `.${error.field}` : ""}:${error.code}`;
    if (error.refused) return { code, layer: error.code === "empty_process_reply" ? "response_generation" : "structured_output", verified: true };
    return { code, layer: error.code === "reply_provider" ? "infrastructure" : "timeout", verified: true };
  }
  if (error instanceof IsolationViolation) return { code: `isolation:${error.effect}`, layer: "authorization", verified: true };
  if (error instanceof CapabilityEnforcementError) return { code: `capability:${error.code}`, layer: "authorization", verified: true };
  if (error instanceof TransitionError) return { code: `transition:${error.code}`, layer: "process_state", verified: true };
  const name = error instanceof Error ? error.message.slice(0, 80) : "unknown";
  return { code: `unclassified:${name}`, layer: "infrastructure", verified: false };
}
