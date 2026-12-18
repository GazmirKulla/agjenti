import { aiUsageLabel, withAiUsageLabel } from "@/lib/ai/usage";
import { capabilities } from "./capabilities";

/**
 * Usage attribution: the OpenAI requests `work` makes are counted for this capability and its agent (the registry's,
 * so the agent is never taken from the model role: utility and assistant models serve both agents).
 * The outermost entry point decides: a reply suggestion runs the Customer Agent's turn inside it and stays a
 * suggestion. Only registered codes label anything, which keeps the workload vocabulary bounded; an unregistered code
 * (a test fails on it) and unlabeled work are counted as unknown, never guessed.
 */
export function withAiWorkload<T>(code: string, work: () => T): T {
  const spec = capabilities[code];
  if (!spec || aiUsageLabel()) return work();
  return withAiUsageLabel({ agent: spec.agent, workload: code }, work);
}

/** The codes entry points label their work with (checked against the registry by the test). */
export const AI_WORKLOADS = ["customer.reply", "customer.reply_suggestion", "customer.reply_suggestion_auto", "assistant.turn", "system.discovery", "system.training"] as const;
