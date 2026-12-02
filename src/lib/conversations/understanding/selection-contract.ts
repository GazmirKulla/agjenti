/**
 * The model's selection among server-provided candidates (semantic_selection), written once with Zod.
 * The model sees only the shape. The server's checks depend on the batch and stay hidden from it: a position
 * in this batch, at most once, a score from 0 to 1, and evidence quoted verbatim from the message or from the
 * candidate it selects. One bad match refuses the whole read.
 */
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";

export type SemanticCandidate = { title: string; body?: string };

/** Evidence must be verbatim server-known text: from the message, or from the candidate it selects (models quote
 * either). Models quote a longer passage as fragments joined by an ellipsis or a line break (a heading and its text);
 * every fragment must then be verbatim. Text found in neither, or only in another candidate, is invented and fails
 * the whole read. */
function quoted(evidence: string, message: string, candidate: SemanticCandidate) {
  const known = (text: string) => message.includes(text) || candidate.title.includes(text) || (candidate.body ?? "").includes(text);
  if (known(evidence)) return true;
  const fragments = evidence.split(/…|\.\.\.|\n/).map(fragment => fragment.trim()).filter(Boolean);
  return fragments.length > 1 && fragments.every(known);
}

function selectionContract(batch: readonly SemanticCandidate[], message: string) {
  const match = z.strictObject({ index: z.int(), score: z.number(), evidence: z.string() }).superRefine((m, ctx) => {
    if (m.index < 0 || m.index >= batch.length) ctx.addIssue({ code: "custom", path: ["index"], message: "not_in_batch" });
    else if (!m.evidence.trim() || !quoted(m.evidence, message, batch[m.index])) ctx.addIssue({ code: "custom", path: ["evidence"], message: "not_quoted" });
    if (m.score < 0 || m.score > 1) ctx.addIssue({ code: "custom", path: ["score"], message: "out_of_range" });
  });
  return z.strictObject({
    matches: z.array(match).refine(list => list.length <= batch.length && new Set(list.map(m => m.index)).size === list.length),
  });
}

/** The JSON Schema the model is asked to fill. */
export const selectionModelSchema = () => modelJsonSchema(selectionContract([], ""));

/** The batch's matches, checked; throws with the failing `path` when any part fails. */
export function readSelection(raw: unknown, batch: readonly SemanticCandidate[], message: string) {
  const checked = selectionContract(batch, message).safeParse(raw);
  if (!checked.success) throw Object.assign(new Error("invalid_selection"), { path: checked.error.issues[0]?.path.join(".") ?? "" });
  return checked.data.matches;
}
