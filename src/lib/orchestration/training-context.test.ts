import { beforeEach, expect, it, vi } from "vitest";
import { initialSnapshot } from "./contracts";
import { processTrainingContext } from "./training-context";
import type { TrainingMemory } from "@/lib/agents/training/model";
const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/agents/training/load", () => ({ loadActiveTrainingMemories: load }));
vi.mock("@/lib/catalogs/source-ranking", () => ({ rankKnowledge: async () => [] }));
function memory(id: string, scope: Partial<TrainingMemory> = {}): TrainingMemory {
  return { id, business_id: "business", kind: "workflow", instruction: id, customer_message: "", desired_response: "", workflow_id: null,
    step_key: null, is_active: true, revision: 1, updated_at: "2026-11-07", ...scope };
}
beforeEach(() => { load.mockReset(); });
it("does not apply workflow-specific training to an informational conversation", async () => {
  load.mockResolvedValue([memory("global", { kind: "style" }), memory("scoped", { workflow_id: "workflow" }), memory("visual", { visual_flow_id: "visual" })]);
  expect((await processTrainingContext(initialSnapshot("business", "conversation", "test"), new Map(), "Explain")).rules.map(r => r.id)).toEqual(["global"]);
});
