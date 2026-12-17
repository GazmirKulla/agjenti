import { withAiUsage } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { processConversation } from "@/lib/orchestration/conversation";
import type { AgentTurnParams, AgentTurnResult } from "./process-agent-turn";
import { isIsolatedExecution } from "@/lib/runtime/execution-context";
import { runIsolated } from "@/lib/orchestration/isolated-run";

/** The single conversation entry point. Transport owns identity, persistence and delivery. */
export async function processConversationMessage(params: AgentTurnParams): Promise<AgentTurnResult> {
  if (params.configurationPreview && (params.mode !== "test" || params.configurationPreview.businessId !== params.businessId)) throw new Error("invalid_configuration_preview");
  if (params.trainingPreview && (params.mode !== "test" || params.trainingPreview.businessId !== params.businessId)) throw new Error("invalid_training_preview");
  const isolated = params.source === "admin_chat_lab" || params.mode === "test" || !!params.visualPreview || isIsolatedExecution();
  if (isolated && !isIsolatedExecution()) return runIsolated(() => processConversationMessage(asIsolated(params)));
  return withAiUsage(params.businessId, () => withAiWorkload("customer.reply", () => processConversation(isolated ? asIsolated(params) : params)));
}

/** A turn that runs isolated is a test turn, whatever its caller said: it changes nothing real. A live caller inside an
 * isolated run keeps its fields, but the coordinator reads no transport in test mode. */
function asIsolated(params: AgentTurnParams): AgentTurnParams {
  return { ...params, mode: "test" } as AgentTurnParams;
}
