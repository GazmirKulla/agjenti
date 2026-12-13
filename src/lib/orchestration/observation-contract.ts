/**
 * The customer agent's reading of a message (process_observation), written once with Zod.
 * The model sees only the shape; the server's stricter rules (lengths, UUID, real dates,
 * "none" means nothing) are hidden checks. A failure names the field that failed (`path`).
 */
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { uuid, validDate } from "@/lib/calendar/model";
import { TransitionError, type Observation } from "./contracts";

// Allowed values, written once: the model's schema and the server's check both come from these.
export const ESCALATION_REASONS = ["dissatisfied", "complaint", "not_helped", "concern", "none"] as const;
export const ESCALATION_SEVERITIES = ["mild", "serious"] as const;
export const STAFF_NEEDS = ["person_requested", "staff_action", "none"] as const;
export const INTEREST_KINDS = ["price", "availability", "contact", "purchase", "none"] as const;
export const CONDITION_OUTCOMES = ["yes", "no", "unclear"] as const;

// Hidden checks: not part of what the model sees, only of what the server accepts.
const text = z.string().refine(v => v.length > 0 && v.length <= 4000);
const nullableText = z.string().nullable().refine(v => v === null || (v.length > 0 && v.length <= 4000));
const bounded = <T extends z.ZodType>(items: T, max: number, min = 0) => z.array(items).refine(a => a.length >= min && a.length <= max);
const scalar = z.union([
  z.string().refine(v => v.length <= 2000),
  z.number().refine(Number.isFinite),
  z.boolean(),
  z.array(z.string().refine(v => v.length <= 2000)).refine(a => a.length <= 32),
]);
const fact = z.strictObject({ fieldId: text, value: scalar, evidence: text });
const command = <K extends readonly [string, ...string[]], S extends z.ZodRawShape>(kinds: K, shape: S) =>
  z.strictObject({ kind: z.enum(kinds), ...shape });

const commandSchema = z.union([
  command(["offer"], { definitionId: text, versionId: text, evidence: text }),
  command(["start"], { definitionId: text, versionId: text, evidence: text, initialFacts: bounded(fact, 64) }),
  command(["decline_offer"], { offerId: text, evidence: text }),
  command(["accept_offer"], { offerId: text, evidence: text, initialFacts: bounded(fact, 64) }),
  command(["facts"], { instanceId: text, values: bounded(fact, 64, 1) }),
  command(["approve"], { instanceId: text, waitId: text, evidence: text, conditions: bounded(text, 8).optional() }),
  command(["decline", "skip_field"], { instanceId: text, waitId: text, evidence: text }),
  command(["use_photo"], { instanceId: text, fieldId: text, photos: bounded(text, 10, 1), evidence: text }),
  command(["cancel", "resume", "suspend"], { instanceId: text, evidence: text }),
]);

export const observationZod = z.strictObject({
  revision: z.int().refine(v => v >= 0),
  needsClarification: z.boolean(),
  closure: z.strictObject({ evidence: text }).nullable().optional(),
  availabilityQuery: z.union([z.null(), z.strictObject({
    definitionId: text, versionId: text, serviceId: z.string().refine(uuid),
    date: z.string().nullable().refine(v => v === null || validDate(v)), evidence: text,
  })]).optional(),
  conditions: bounded(z.strictObject({
    definitionId: text, versionId: text, instanceId: nullableText, stepId: text, outcome: z.enum(CONDITION_OUTCOMES), evidence: text,
  }), 64).optional(),
  commands: bounded(commandSchema, 32),
  asks: bounded(z.strictObject({ kind: z.enum(["info", "condition", "staff", "change_after_effect", "withdrawn"]), question: text, evidence: text,
    waitId: nullableText, sameAs: nullableText, supersedes: nullableText,
    stock: z.strictObject({ productId: text, quantity: z.number().refine(v => Number.isInteger(v) && v > 0 && v <= 100000) }).nullable() }), 8).optional(),
  escalation: z.strictObject({ needed: z.boolean(), reason: z.enum(ESCALATION_REASONS), severity: z.enum(ESCALATION_SEVERITIES), evidence: z.string() }).optional(),
  staffNeed: z.strictObject({ kind: z.enum(STAFF_NEEDS), evidence: z.string() }).optional(),
  interest: z.strictObject({ shown: z.boolean(), kind: z.enum(INTEREST_KINDS), summary: z.string(), evidence: z.string() }).optional(),
});

/** Checks the model's reading and shapes it: "none" and quoteless escalation or interest mean nothing. */
export function parseObservationZod(value: unknown): Observation {
  // A null list of conditions reads as an empty one.
  const input = value && typeof value === "object" && !Array.isArray(value) && (value as { conditions?: unknown }).conditions === null
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "conditions")) : value;
  const parsed = observationZod.safeParse(input);
  if (!parsed.success) throw Object.assign(new TransitionError("invalid_observation"), { path: parsed.error.issues[0]?.path.join(".") ?? "" });
  const v = parsed.data;
  const conditions = v.conditions ?? [];
  // A concern (doubt before buying, haggling, asking whether this is a bot) is the agent's to answer: never a reason for a person.
  const reason = v.escalation?.reason;
  const escalation = v.escalation && v.escalation.needed && reason !== undefined && reason !== "none" && reason !== "concern"
    && v.escalation.evidence.length > 0 && v.escalation.evidence.length <= 4000
    ? { reason, severity: v.escalation.severity, evidence: v.escalation.evidence } : undefined;
  const staffNeed = v.staffNeed && v.staffNeed.kind !== "none" && v.staffNeed.evidence.length > 0 && v.staffNeed.evidence.length <= 4000
    ? { kind: v.staffNeed.kind, evidence: v.staffNeed.evidence } : undefined;
  const summary = v.interest?.summary.trim().slice(0, 300) ?? "";
  const interest = v.interest && v.interest.shown && v.interest.kind !== "none" && v.interest.evidence.length > 0 && v.interest.evidence.length <= 4000 && summary
    ? { kind: v.interest.kind, summary, evidence: v.interest.evidence } : undefined;
  return {
    revision: v.revision, commands: v.commands as Observation["commands"], needsClarification: v.needsClarification,
    ...(conditions.length ? { conditions } : {}), ...(escalation ? { escalation } : {}), ...(staffNeed ? { staffNeed } : {}), ...(interest ? { interest } : {}),
    ...(v.closure ? { closure: v.closure } : {}),
    ...(v.asks?.length ? { asks: v.asks } : {}),
    ...(v.availabilityQuery ? { availabilityQuery: v.availabilityQuery } : {}),
  };
}

/** The JSON Schema the model is asked to fill: the shape only, without the hidden checks. */
export const observationModelSchema = () => modelJsonSchema(observationZod);

/**
 * The optional request to see a reference's image (docs/research/instagram-coverage-plan.md §4). Only a turn that
 * offers references the agent may ask to see uses the schema with this field; every other turn keeps the schema above
 * unchanged. The server keeps only refs it offered, at most two, and reads them once.
 */
export const VISUAL_REQUEST_LIMIT = 2;
const visualRequestZod = observationZod.extend({ needsVisual: z.array(z.string().refine(v => v.length > 0 && v.length <= 16)) });
export const observationWithVisualModelSchema = () => modelJsonSchema(visualRequestZod);

/** Splits the visual request off the reading; the rest is checked exactly as any reading. Unknown refs are dropped. */
export function takeVisualRequest(value: unknown, offered: readonly string[]): { rest: unknown; refs: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("needsVisual" in value)) return { rest: value, refs: [] };
  const { needsVisual, ...rest } = value as Record<string, unknown>;
  const allowed = new Set(offered);
  const refs = Array.isArray(needsVisual) ? [...new Set(needsVisual.filter((ref): ref is string => typeof ref === "string" && allowed.has(ref)))].slice(0, VISUAL_REQUEST_LIMIT) : [];
  return { rest, refs };
}
