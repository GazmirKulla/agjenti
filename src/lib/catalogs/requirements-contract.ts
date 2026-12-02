/**
 * The model's reading of a catalog request (catalog_requirements), written once with Zod. With routing (the
 * customer agent's turn) the reading also says which domain the message belongs to and whether it continues the
 * pending catalog question.
 *
 * The model sees only the shape. The server's checks depend on the turn and stay hidden from it: evidence must be
 * copied from the customer's message, and a value must be one of the catalogs' own labels or words of the message.
 * A requirement is either both null (not asked) or both filled. The reading is refused whole when any part fails.
 */
import { z } from "zod";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { questions, type Requirements } from "./ranking";

export const CATALOG_DOMAINS = ["catalog", "product", "general"] as const;
export type CatalogDomain = (typeof CATALOG_DOMAINS)[number];

const KEYS = Object.keys(questions) as (keyof Requirements)[];
/** Labels the catalogs carry for each requirement (brands, years, ...). */
export type SupportedLabels = Record<string, readonly string[]>;
type Turn = { message: string; supported: SupportedLabels };

const filled = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const quoted = ({ message }: Turn) => z.string().refine(v => v.trim().length > 0 && message.includes(v));

function requirement(turn: Turn, key: keyof Requirements) {
  const allowed = turn.supported[key] ?? [];
  return z.strictObject({ value: z.union([z.string(), z.null()]), evidence: z.union([z.string(), z.null()]) })
    .superRefine(({ value, evidence }, ctx) => {
      if (value === null && evidence === null) return;
      if (!filled(value) || value.length >= 300 || !(allowed.includes(value) || turn.message.includes(value)))
        ctx.addIssue({ code: "custom", path: ["value"], message: "invalid_value" });
      if (!filled(evidence) || !turn.message.includes(evidence))
        ctx.addIssue({ code: "custom", path: ["evidence"], message: "invalid_evidence" });
    });
}

const requirementsContract = (turn: Turn) => z.strictObject(Object.fromEntries(KEYS.map(key => [key, requirement(turn, key)])));

const routingContract = (turn: Turn) => z.strictObject({
  domain: z.enum(CATALOG_DOMAINS),
  continuePending: z.boolean(),
  evidence: quoted(turn),
  requirements: requirementsContract(turn),
});

/** The JSON Schema the model is asked to fill; the hidden checks do not depend on the turn's data here. */
export const catalogRequirementsSchema = (routing: boolean) => {
  const turn: Turn = { message: "", supported: {} };
  return modelJsonSchema(routing ? routingContract(turn) : requirementsContract(turn));
};

export type CatalogReading = { routing?: { domain: CatalogDomain; continuePending: boolean }; requirements: Requirements };

/** The model's reading checked against this turn. Throws `invalid_catalog_reading` with the failing `path`. */
export function readCatalogRequirements(raw: unknown, turn: Turn & { routing: boolean }): CatalogReading {
  const checked = (turn.routing ? routingContract(turn) : requirementsContract(turn)).safeParse(raw);
  if (!checked.success) throw Object.assign(new Error("invalid_catalog_reading"), { path: checked.error.issues[0]?.path.join(".") ?? "" });
  const data = checked.data as Record<string, unknown>;
  const fields = (turn.routing ? data.requirements : data) as Record<string, { value: string | null }>;
  const requirements: Requirements = {};
  for (const key of KEYS) if (fields[key].value !== null) requirements[key] = fields[key].value as string;
  return { ...(turn.routing ? { routing: { domain: data.domain as CatalogDomain, continuePending: data.continuePending as boolean } } : {}), requirements };
}
