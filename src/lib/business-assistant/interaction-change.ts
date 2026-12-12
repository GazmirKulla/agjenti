import { z } from "zod";
import { COMPARES, MAX_DAYS, MAX_LIMIT, PERIODS } from "./analytics/catalog";
import { QueryDescriptor } from "@/lib/presentation/protocol";

/**
 * Phase 3: the changes a control may ask of a stored analytics query — another period, comparison or ranking limit.
 * Values come from the analytics catalog (no second schema); the result is checked again by the analytics contract
 * (reader-contracts.ts) before it is read. A custom range is not offered here: it needs dates the owner types.
 */
export const CHANGE_PERIODS = PERIODS.filter(p => p !== "range");
export const QueryChange = z.strictObject({
  period: z.enum(CHANGE_PERIODS as [string, ...string[]]).optional(),
  days: z.number().int().min(1).max(MAX_DAYS).optional(),
  compare: z.enum(COMPARES).optional(),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
});
export type QueryChange = z.infer<typeof QueryChange>;

/** The stored query with the asked change; what the change does not name stays as it was read. */
export function applyQueryChange(args: Record<string, string | number>, change: QueryChange): Record<string, string | number> {
  const next = { ...args };
  if (change.period) {
    next.period = change.period;
    delete next.from; delete next.to; delete next.days;
    if (change.period === "last_n_days") next.days = change.days ?? 30;
  }
  if (change.compare) { if (change.compare === "none") delete next.compare; else next.compare = change.compare; }
  // A limit ranks groups: it applies only to a grouped query.
  if (change.limit !== undefined && next.group_by) next.limit = change.limit;
  return next;
}

/** The choices the period control offers, as the owner reads them. */
export const PERIOD_CHOICES: { label: string; change: QueryChange }[] = [
  { label: "Sot", change: { period: "today" } },
  { label: "Këtë javë", change: { period: "this_week" } },
  { label: "Javën e kaluar", change: { period: "last_week" } },
  { label: "Këtë muaj", change: { period: "this_month" } },
  { label: "Muajin e kaluar", change: { period: "last_month" } },
  { label: "7 ditët e fundit", change: { period: "last_n_days", days: 7 } },
  { label: "30 ditët e fundit", change: { period: "last_n_days", days: 30 } },
  { label: "90 ditët e fundit", change: { period: "last_n_days", days: 90 } },
];
export const COMPARE_CHOICES: { label: string; value: (typeof COMPARES)[number] }[] = [
  { label: "Pa krahasim", value: "none" },
  { label: "Me periudhën e mëparshme", value: "previous_period" },
  { label: "Me të njëjtat ditë më parë", value: "previous_elapsed" },
];
export const LIMIT_CHOICES = [5, 10, 20] as const;

/** A change as a lookup key, the same however its fields were set (the lab's synthetic adapter, tests). */
export const changeKey = (change: QueryChange) => JSON.stringify(Object.keys(change).sort().map(k => [k, change[k as keyof QueryChange]]));

/** A view of a stored reply as the owner changed it: the signed query, its dataset and the change applied (untrusted). */
export const InteractionView = z.strictObject({ dataset: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), query: QueryDescriptor, change: QueryChange });
export type InteractionView = z.infer<typeof InteractionView>;
/**
 * Phase 4b: a calculation the owner changed in the live reply: the server's signed calculation and the owner's values
 * for its editable inputs (untrusted; the server verifies the signature and recomputes, interaction-view.ts).
 */
export const CalculationView = z.strictObject({ dataset: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
  calculation: z.record(z.string().max(40), z.unknown()), inputs: z.record(z.string().max(40), z.number().finite().nullable()) });
export type CalculationView = z.infer<typeof CalculationView>;
/** What the next message may carry: a changed analytics view or a changed calculation. */
export const ActiveViewInput = z.union([InteractionView, CalculationView]);
export type ActiveViewInput = z.infer<typeof ActiveViewInput>;
