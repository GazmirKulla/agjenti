import { createHash } from "node:crypto";
import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import { businessCapabilities } from "@/lib/registry/business-capabilities";

/**
 * Phase 4: proactive actions. One shared step between what the Assistant found and what the business does:
 *
 *   recommendation  what a Phase 2 reading or a Phase 3 finding suggests, in words (already stored by those phases)
 *   proposed        one registry operation with its input, prepared by the existing coordinator (prepareOperation) into
 *                   the preview the owner confirms everywhere else; stored, nothing executed
 *   approved        the owner approved this exact preview; the server re-prepares it and claims it once
 *   executed        executeOperation ran it, with its receipt (business_operation_receipts)
 *   verified        the source's own measure changed after execution (a finding no longer observed); read, not claimed
 *
 * The model chooses among the operations the server offers (registry entries marked proactive whose module the business
 * has) and drafts their input from the evidence it is given. The server decides what holds: the operation is offered,
 * the fields are the operation's own, every id is one the server gave, every basis ref is real. It is never authority:
 * the owner approves, and the operation's own handler validates again. No phrase lists, no topic rules.
 */
export const ACTION_CONTRACT = "proactive-action-1";
export const actionPrompt = () => prompt("asistenti/veprimi-proaktiv");
export const actionPromptHash = () => createHash("sha256").update(actionPrompt()).digest("hex");
export const ACTION_FORMAT = "proactive_action";
export const DECISIONS = ["propose", "no_action", "not_supported", "insufficient_evidence"] as const;
export type Decision = (typeof DECISIONS)[number];
/** Stored states (see the migration); "approved" is the moment a proposal moves to executing. */
export const ACTION_STATES = ["proposed", "executing", "executed", "failed", "uncertain", "rejected", "expired"] as const;
export type ActionState = (typeof ACTION_STATES)[number];
/** What the owner sees for each state: the stage of the chain it has reached. */
export type ActionStage = "recommendation" | "proposed" | "approved" | "executed" | "verified";
export const PROPOSAL_DAYS = 7;

/** The registry operations Phase 4 may prepare: declared there, never listed here. */
export const proactiveOperations = () => Object.entries(businessCapabilities).flatMap(([key, capability]) => {
  const operation = "operation" in capability ? capability.operation as { fields: readonly string[]; description: string; proactive?: true } : null;
  return operation?.proactive ? [{ key, title: "title" in capability ? capability.title : key, module: ("module" in capability ? capability.module : null) ?? null, fields: operation.fields, description: operation.description }] : [];
});
export type OfferedOperation = ReturnType<typeof proactiveOperations>[number];

/** What the model is asked for. inputJson is a JSON object as text: its shape is the operation's, checked by the server. */
export const actionShape = z.object({
  decision: z.enum(DECISIONS),
  operation: z.string().nullable(),
  inputJson: z.string().nullable(),
  rationale: z.string(),
  /** Refs of the evidence and records the action rests on, copied from the input. */
  basis: z.array(z.string()).describe("Only the ref values of the evidence and records, e.g. e1, r2; never quoted text."),
  /** What the business would need for an action the offered operations cannot do; null otherwise. */
  missing: z.string().nullable(),
}).strict();
export type RawAction = z.output<typeof actionShape>;

/** The recommendation and its grounds, as the server gives them; refs are short and mapped back by the server. */
export type ActionSource = {
  kind: "finding" | "reading";
  statement: string;
  recommendation: string | null;
  evidence: { ref: string; quote: string; conversationId: string | null }[];
  records: { ref: string; id: string; kind: string; title: string; text: string }[];
};
export type ActionInput = { business: { name: string; instructions: string }; source: ActionSource; offered: OfferedOperation[] };

export type CheckedAction =
  | { status: "proposed"; operation: string; input: Record<string, unknown>; rationale: string; basis: string[] }
  | { status: "no_action" | "not_supported" | "insufficient_evidence"; rationale: string; missing: string | null }
  | { status: "invalid"; code: string };

/** Every id the input may name: the records' own ids and the conversations of the evidence. Identity, not meaning. */
const idsOf = (source: ActionSource) => new Set([...source.records.map(r => r.id), ...source.evidence.flatMap(e => e.conversationId ? [e.conversationId] : [])]);
const ID_FIELDS = new Set(["id", "conversationId", "requestId", "orderId"]);

/** The server's rules over the model's answer. Pure. */
export function checkAction(raw: RawAction, input: ActionInput): CheckedAction {
  const rationale = raw.rationale.trim().slice(0, 600);
  if (!rationale) return { status: "invalid", code: "empty_rationale" };
  if (raw.decision !== "propose") {
    if (raw.operation || raw.inputJson) return { status: "invalid", code: "operation_without_proposal" };
    if (raw.decision === "not_supported" && !raw.missing?.trim()) return { status: "invalid", code: "unsupported_without_need" };
    return { status: raw.decision, rationale, missing: raw.missing?.trim() || null };
  }
  const offered = input.offered.find(o => o.key === raw.operation);
  if (!offered) return { status: "invalid", code: "operation_not_offered" };
  let parsed: unknown;
  try { parsed = JSON.parse(raw.inputJson ?? ""); } catch { return { status: "invalid", code: "input_not_json" }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { status: "invalid", code: "input_not_object" };
  const values = parsed as Record<string, unknown>;
  if (!Object.keys(values).length) return { status: "invalid", code: "input_empty" };
  if (Object.keys(values).some(field => !offered.fields.includes(field))) return { status: "invalid", code: "field_not_allowed" };
  const known = idsOf(input.source);
  if (Object.entries(values).some(([field, value]) => ID_FIELDS.has(field) && value !== null && value !== undefined && !known.has(String(value))))
    return { status: "invalid", code: "unknown_id" };
  const refs = new Set([...input.source.evidence.map(e => e.ref), ...input.source.records.map(r => r.ref)]);
  const basis = [...new Set(raw.basis)];
  if (!basis.length) return { status: "invalid", code: "no_basis" };
  if (basis.some(ref => !refs.has(ref))) return { status: "invalid", code: "unknown_basis" };
  return { status: "proposed", operation: offered.key, input: values, rationale, basis: basis.slice(0, 10) };
}

/** One model call; the check is the server's. A failure is its own result and never a proposal. */
export async function draftAction(input: ActionInput, timeoutMs = 45_000): Promise<{ ok: true; action: CheckedAction } | { ok: false; reason: ModelFailure }> {
  const answer = await structured({ role: "assistant", name: ACTION_FORMAT, schema: actionShape, instructions: actionPrompt(), timeoutMs, maxOutputTokens: 1_200,
    input: JSON.stringify({ business: input.business,
      source: { kind: input.source.kind, statement: input.source.statement, recommendation: input.source.recommendation,
        evidence: input.source.evidence.map(({ ref, quote }) => ({ ref, quote })),
        records: input.source.records.map(({ ref, kind, title, text, id }) => ({ ref, kind, id, title, text: text.slice(0, 800) })),
        conversations: [...new Set(input.source.evidence.flatMap(e => e.conversationId ? [e.conversationId] : []))] },
      operations: input.offered.map(({ key, title, fields, description }) => ({ key, title, fields, description })) }) });
  if (!answer.ok) return { ok: false, reason: answer.reason };
  return { ok: true, action: checkAction(answer.value, input) };
}

/** The stage the owner sees: a stored state, and whether the outcome was measured with enough observation (Phase 5). */
export function stageOf(state: ActionState, outcome: string): ActionStage {
  // "Verified" means measured with enough observation, whichever way it went (improved or unchanged).
  if (state === "executed") return outcome === "improved" || outcome === "no_change" ? "verified" : "executed";
  // Uncertain: approved, and whether it ran is not known (the outcome's execution says what the receipt shows).
  if (state === "executing" || state === "uncertain") return "approved";
  if (state === "proposed") return "proposed";
  return "recommendation";
}

/** A stable hash of what the owner approves: the operation, its input and the preview the coordinator produced. */
export const previewHash = (operation: string, input: unknown, preview: unknown) =>
  createHash("sha256").update(JSON.stringify([operation, input, preview])).digest("hex");
