import { prompt } from "@/lib/ai/prompts/files";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/ai/model-roles";
import { visualGraphHash } from "@/lib/workflows/visual/graph-hash";
import type { VisualGraph } from "@/lib/workflows/visual/types";
import { AssistantError } from "./model";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { z } from "zod";

/** Prompt text: prompts/asistenti/workflow-menyra.md */
export const WORKFLOW_REQUEST_MODE_PROMPT = () => prompt("asistenti/workflow-menyra");

export type WorkflowRequestReview = { mode: "publish" | "draft" | "preview" | "read" | "clarify"; quote: string; question: string; candidateHash: string; revision: number; expires: number };

export const WORKFLOW_REQUEST_MODES = ["publish", "draft", "preview", "read", "clarify"] as const;
type Bound = { request: string; candidateHash: string; revision: number };
/**
 * The model's reading of a workflow change request, written once with Zod. Hidden checks bind it to this request
 * and candidate: the owner's own words, the same candidate hash and revision, and a question only to clarify.
 */
function workflowRequestContract({ request, candidateHash, revision }: Bound) {
  return z.object({
    mode: z.enum(WORKFLOW_REQUEST_MODES),
    quote: z.string().refine(v => v.trim().length > 0 && request.includes(v)),
    question: z.string().refine(v => v.length <= 1000),
    candidateHash: z.string().refine(v => v === candidateHash),
    revision: z.int().refine(v => v === revision),
  }).refine(v => v.mode === "clarify" || !v.question.trim(), { path: ["question"] });
}
export const workflowRequestSchema = modelJsonSchema(workflowRequestContract({ request: "", candidateHash: "", revision: 0 }));
export function readWorkflowRequest(value: unknown, bound: Bound): Omit<WorkflowRequestReview, "expires"> {
  const read = workflowRequestContract(bound).safeParse(value);
  if (!read.success) throw new AssistantError("Kërkesa nuk u lidh me ndryshimin e saktë. Propozimi nuk u aplikua.");
  return read.data;
}

/** Interpretation is evidence, not write authority. The caller binds it to the
 * server-loaded candidate; the existing writer checks tenant, actor and revision. */
export async function reviewWorkflowRequest(request: string, history: { role: string; content: string }[], before: VisualGraph, candidate: VisualGraph, revision: number): Promise<WorkflowRequestReview> {
  if (!process.env.OPENAI_API_KEY) throw new AssistantError("Kërkesa për ndryshim nuk u verifikua. Propozimi nuk u aplikua.");
  const candidateHash = visualGraphHash(candidate);
  const response = await new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30000, maxRetries: 1 }).responses.create({
    model: modelFor("assistant"), store: false, max_output_tokens: 1500,
    instructions: WORKFLOW_REQUEST_MODE_PROMPT(),
    input: JSON.stringify({ request, history, before, candidate, candidateHash, revision }),
    text: { format: { type: "json_schema", name: "workflow_request", strict: true, schema: workflowRequestSchema } },
  });
  if (response.status !== "completed") throw new AssistantError("Verifikimi i kërkesës nuk u përfundua. Propozimi nuk u aplikua.");
  return { ...readWorkflowRequest(JSON.parse(response.output_text), { request, candidateHash, revision }), expires: Date.now() + 600000 };
}
