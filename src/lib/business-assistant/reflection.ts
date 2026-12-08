import { createHash } from "node:crypto";
import { z } from "zod";
import { structured, type ModelFailure } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import type { Consolidation, ConsolidationItem } from "@/lib/knowledge/consolidation";
import type { Experience, ExperienceFact } from "./experience";
import type { OfferedOperation } from "./proactive-actions";

/**
 * Phase 6 reflection (docs/audits/proactive-6-learning.md §4). One bounded model call per business per week over what
 * the deterministic half computed: the experience facts (experience.ts) and the consolidation items (consolidation.ts),
 * plus the records they name. The model writes typed notes; the server decides what holds:
 *   fact             restates computed facts or items; cites only them (x…, c…)
 *   observation      something the facts show together; cites facts, items or records
 *   hypothesis       a possible explanation; must say what is uncertain about it
 *   lesson           what to keep doing or avoid; must rest on a measured fact (worked, did_not_help, failed, mixed) or
 *                    on a consolidation item, never on an "uncertain" one
 *   proposed_change  one offered registry operation with its input (as in Phase 4), resting on a measured fact or an item;
 *                    stored as a note only: it becomes a proposal when the owner asks, and runs only when approved
 * Every ref must be one the server gave. Notes are deduplicated by what they rest on (kind, evidence, change), not by
 * their wording. Nothing here writes knowledge, instructions, policies or prompts.
 */
export const REFLECTION_CONTRACT = "reflection-1";
export const REFLECTION_FORMAT = "learning_reflection";
export const reflectionPrompt = () => prompt("asistenti/reflektimi");
export const reflectionPromptHash = () => createHash("sha256").update(reflectionPrompt()).digest("hex");
export const NOTE_KINDS = ["fact", "observation", "hypothesis", "lesson", "proposed_change"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const MAX_NOTES = 8;

export const reflectionShape = z.object({
  notes: z.array(z.object({
    kind: z.enum(NOTE_KINDS),
    statement: z.string(),
    evidence: z.array(z.string()).describe("Only ref values given in the input (x1, c2, r3); never quoted text."),
    uncertainty: z.string().nullable(),
    operation: z.string().nullable(),
    inputJson: z.string().nullable(),
  }).strict()).max(MAX_NOTES),
}).strict();
export type RawReflection = z.output<typeof reflectionShape>;

export type ReflectionRecord = { ref: string; id: string; kind: string; title: string; text: string };
export type ReflectionInput = {
  business: { name: string };
  experience: Experience;
  consolidation: Consolidation;
  records: ReflectionRecord[];
  offered: OfferedOperation[];
};
export type CheckedNote = { kind: NoteKind; statement: string; evidence: string[]; uncertainty: string | null;
  change: { operation: string; input: Record<string, unknown> } | null; signature: string };
export type CheckedReflection = { notes: CheckedNote[]; dropped: { index: number; code: string }[] };

const MEASURED = new Set(["worked", "did_not_help", "failed", "mixed"]);
const ID_FIELDS = new Set(["id", "conversationId", "requestId", "orderId"]);

/** Typed, stored refs of a consolidation item. */
function itemRefs(item: ConsolidationItem): string[] {
  if (item.kind === "duplicate") return item.refs;
  if (item.kind === "outdated") return [item.ref];
  return ["review:knowledge"];
}
export const itemRefsOf = itemRefs;

/** The server's rules over the model's notes. Pure. Invalid notes are dropped with a code; valid ones are kept. */
export function checkReflection(raw: RawReflection, input: ReflectionInput): CheckedReflection {
  const facts = new Map<string, ExperienceFact>(input.experience.facts.map(f => [f.ref, f]));
  const items = new Map<string, ConsolidationItem>(input.consolidation.items.map((item, i) => [`c${i + 1}`, item]));
  const records = new Map(input.records.map(r => [r.ref, r]));
  const recordIds = new Set([...input.records.map(r => r.id), ...input.consolidation.items.flatMap(itemRefs).map(ref => ref.split(":")[1])]);
  const notes: CheckedNote[] = [];
  const dropped: CheckedReflection["dropped"] = [];
  const seen = new Set<string>();
  raw.notes.slice(0, MAX_NOTES).forEach((note, index) => {
    const drop = (code: string) => dropped.push({ index, code });
    const statement = note.statement.trim().slice(0, 600);
    if (!statement) return drop("empty_statement");
    const evidence = [...new Set(note.evidence)];
    if (!evidence.length) return drop("no_evidence");
    if (evidence.some(ref => !facts.has(ref) && !items.has(ref) && !records.has(ref))) return drop("unknown_ref");
    const rests = (ref: string) => items.has(ref) || MEASURED.has(facts.get(ref)?.label ?? "");
    if (note.kind === "fact" && evidence.some(ref => records.has(ref))) return drop("fact_beyond_computed");
    const uncertainty = note.uncertainty?.trim().slice(0, 400) || null;
    if (note.kind === "hypothesis" && !uncertainty) return drop("hypothesis_without_uncertainty");
    if ((note.kind === "lesson" || note.kind === "proposed_change") && !evidence.some(rests)) return drop("not_measured");
    let change: CheckedNote["change"] = null;
    if (note.kind === "proposed_change") {
      const offered = input.offered.find(o => o.key === note.operation);
      if (!offered) return drop("operation_not_offered");
      let parsed: unknown;
      try { parsed = JSON.parse(note.inputJson ?? ""); } catch { return drop("input_not_json"); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.keys(parsed).length) return drop("input_not_object");
      const values = parsed as Record<string, unknown>;
      if (Object.keys(values).some(field => !offered.fields.includes(field))) return drop("field_not_allowed");
      if (Object.entries(values).some(([field, value]) => ID_FIELDS.has(field) && value != null && !recordIds.has(String(value)))) return drop("unknown_id");
      change = { operation: offered.key, input: values };
    } else if (note.operation || note.inputJson) return drop("change_without_proposal");
    // Stored evidence: the records each ref stands for, so the owner (and the next run) can open them.
    const stored = [...new Set(evidence.flatMap(ref => facts.get(ref)?.evidence ?? (items.has(ref) ? itemRefs(items.get(ref)!) : [`${records.get(ref)!.kind}:${records.get(ref)!.id}`])))].slice(0, 12);
    if (!stored.length) return drop("no_evidence");
    const signature = createHash("sha256").update(JSON.stringify([REFLECTION_CONTRACT, note.kind, [...stored].sort(), change])).digest("hex");
    if (seen.has(signature)) return drop("duplicate");
    seen.add(signature);
    notes.push({ kind: note.kind, statement, evidence: stored, uncertainty, change, signature });
  });
  return { notes, dropped };
}

/** One model call; the check is the server's. A failure is its own result and never a note. */
export async function reflect(input: ReflectionInput, timeoutMs = 60_000): Promise<{ ok: true; reflection: CheckedReflection } | { ok: false; reason: ModelFailure }> {
  const answer = await structured({ role: "assistant", name: REFLECTION_FORMAT, schema: reflectionShape, instructions: reflectionPrompt(), timeoutMs, maxOutputTokens: 2_000,
    input: JSON.stringify({ business: input.business,
      facts: input.experience.facts.map(({ ref, subject, label, counts }) => ({ ref, subject, label, counts })),
      consolidation: input.consolidation.items.map((item, i) => ({ ref: `c${i + 1}`, ...item })),
      records: input.records.map(({ ref, kind, id, title, text }) => ({ ref, kind, id, title, text: text.slice(0, 600) })),
      operations: input.offered.map(({ key, title, fields, description }) => ({ key, title, fields, description })) }) });
  if (!answer.ok) return { ok: false, reason: answer.reason };
  return { ok: true, reflection: checkReflection(answer.value, input) };
}
