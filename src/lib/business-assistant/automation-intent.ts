import { z } from "zod";
import { AssistantError } from "./assistant-error";

/** Model-authored intent only. Server assessments and approvals are separate. */
export type AutomationIntent = {
  requestedBehaviors: { description: string; capabilityKeys: string[] }[];
  assumptions: string[];
  clarificationQuestions: string[];
};

/**
 * The intent the model writes for an automation plan, written once with Zod: one to 16 requested behaviors, each
 * with a description and capability keys, and up to 16 assumptions and questions. Limits the model is told
 * (lengths, counts) are part of its schema; that no text is blank is the server's own check.
 */
const text = z.string().max(500).refine(value => value.trim().length > 0);
const texts = z.array(text).max(16);
export const automationIntentContract = z.object({
  requestedBehaviors: z.array(z.object({ description: text, capabilityKeys: texts })).min(1).max(16),
  assumptions: texts,
  clarificationQuestions: texts,
});

/** Null when there is no automation; extra keys the model adds (approvals, readiness) are never read. */
export function readAutomationIntent(raw: unknown): AutomationIntent | undefined {
  if (raw == null) return undefined;
  const read = automationIntentContract.safeParse(raw);
  if (!read.success) throw new AssistantError("Propozimi i automatizimit nuk është i vlefshëm.");
  const { requestedBehaviors, assumptions, clarificationQuestions } = read.data;
  return { requestedBehaviors: requestedBehaviors.map(b => ({ description: b.description, capabilityKeys: [...new Set(b.capabilityKeys)] })), assumptions, clarificationQuestions };
}
