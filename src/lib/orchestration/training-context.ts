import { loadActiveTrainingMemories } from "@/lib/agents/training/load";
import { selectTrainingContext, type TrainingMemory } from "@/lib/agents/training/model";
import type { Snapshot } from "./contracts";
import type { ProcessVersion } from "./linear-definition";
import { visualNodeForStep } from "./visual-definition";

/** Training remains scoped to the pinned process and its authored editor step (workflows never take orders). */
export async function processTrainingContext(state: Snapshot, versions: ReadonlyMap<string, ProcessVersion>, message: string, preview?: TrainingMemory[]) {
  const instance = state.focusId ? state.instances[state.focusId] : Object.values(state.instances).at(-1);
  const version = instance ? versions.get(instance.versionId) : undefined;
  // A training test adds the proposed examples (newest first) to the approved ones.
  const memories = [...(preview ?? []), ...await loadActiveTrainingMemories(state.businessId)];
  const visual = instance && version ? { flowId: instance.definitionId, nodeId: visualNodeForStep(version, instance.stepId) } : undefined;
  return selectTrainingContext(memories, null, null, message, visual);
}
