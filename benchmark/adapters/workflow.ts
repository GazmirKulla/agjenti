import { z } from "zod";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { reviewWorkflowSemantics, WorkflowSemanticReviewError } from "@/lib/capabilities/workflow-semantics";
import { validateVisualGraph } from "@/lib/workflows/visual/model";
import { singleCallAdapter } from "./single";

/**
 * Workflow intelligence through the production semantic review of an owner's request (and of a graph when there is
 * one): which registered capabilities the process needs, each with a quote from the request as evidence. A graph in
 * the input is first checked by the production graph validator, so an invalid one is reported, not reviewed.
 */
export const workflowInput = z.object({
  request: z.string().min(1),
  graph: z.unknown().optional(),
  behaviors: z.array(z.object({ description: z.string().min(1), capabilityKeys: z.array(z.string()) }).strict()).default([]),
}).strict();

export const workflowAdapter = singleCallAdapter({
  subsystem: "workflow",
  entry: ["src/lib/capabilities/workflow-semantics.ts#reviewWorkflowSemantics", "src/lib/workflows/visual/model.ts#validateVisualGraph"],
  dimensions: ADAPTER_DIMENSIONS.workflow,
  setup: z.object({}).strict(), input: workflowInput,
  call: async (_setup, input) => {
    const checked = input.graph === undefined ? undefined : validateVisualGraph(input.graph);
    if (checked && !checked.graph) return { output: { graphErrors: checked.errors.map(e => e.message), reviewed: false } };
    try {
      const review = await reviewWorkflowSemantics(input.request, checked?.graph, input.behaviors);
      return { output: { ...review, reviewed: true, graphErrors: checked?.errors.map(e => e.message) ?? [] }, text: JSON.stringify(review) };
    } catch (error) {
      // A refusal of the review is the production decision, observed as such; anything else fails the turn.
      if (error instanceof WorkflowSemanticReviewError) return { output: { reviewed: false, refused: error.reason } };
      throw error;
    }
  },
});
