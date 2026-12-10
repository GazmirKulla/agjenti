import { z } from "zod";

/**
 * The argument contract of each Step 1a reader: its kind, the workspace module it needs, one sentence the planner reads
 * to choose it, and the Zod schema of its arguments. This is the one source of a reader's arguments: readProposal accepts
 * exactly these keys for a reader search (model.ts), runSearch checks the values against the schema, and the planner's
 * catalog is generated from it (readers.ts). No server code here, so the client-side proposal reader can import it.
 */
const optionalUuid = z.uuid().optional();
export const READER_CONTRACTS = {
  follow_up: { module: "inbox", about: "What needs the owner's attention now, as the Home follow-ups show it: waiting customers, stalled orders, unanswered questions, drafts to review; each with since when.",
    args: z.strictObject({}) },
  discovery: { module: "inbox", about: "Recurring patterns and hypotheses found across customer conversations by the discovery runs, with how many customers support or contradict each, the window read, and whether the latest run still saw it. AI findings, not statistics.",
    args: z.strictObject({ status: z.enum(["observed", "unobserved", "not_observed"]).optional() }) },
  understanding: { module: "inbox", about: "The stored AI readings of follow-up cases (what the case needs and why, or what evidence is missing): this person's own and the business's automatic ones, newest per case; optionally for one conversation id.",
    args: z.strictObject({ conversation_id: optionalUuid }) },
  action_outcome: { module: "inbox", about: "Steps the Assistant proposed from follow-ups, discoveries or lessons in the last 90 days: the owner's decision, whether it ran, and its measured outcome once stored (improved means the situation changed after it, not that it caused it).",
    args: z.strictObject({ state: z.enum(["proposed", "executed", "uncertain", "rejected", "expired", "failed"]).optional() }) },
  experience: { module: "inbox", about: "Counts over the last 90 days of what the business's own history recorded: proposed steps and the owner's decisions, their measured outcomes, feedback on readings and notices, discoveries and continuations, each labelled worked, did_not_help, failed, mixed or uncertain by arithmetic (correlation only).",
    args: z.strictObject({}) },
  lesson: { module: "inbox", about: "The weekly reflection's lessons from the last 60 days (what the history suggests, its uncertainty, the change it proposes) and whether the owner accepted or dismissed each, with the latest reflection run.",
    args: z.strictObject({ state: z.enum(["open", "accepted", "dismissed"]).optional() }) },
  order_detail: { module: "orders", about: "One order in full by its id or number: its products and quantities, totals, where it is now (Agjenti's status and what it proves, the business website's status, the courier's parcel and tracking history) and every recorded change.",
    args: z.strictObject({ order_id: optionalUuid, order_number: z.coerce.number().int().positive().optional() })
    .refine(a => Boolean(a.order_id) !== Boolean(a.order_number), "exactly one of order_id, order_number") },
} as const satisfies Record<string, { module: string; about: string; args: z.ZodObject }>;

export type ReaderKind = keyof typeof READER_CONTRACTS;
export const isReaderKind = (kind: unknown): kind is ReaderKind => typeof kind === "string" && Object.hasOwn(READER_CONTRACTS, kind);
/** The argument keys a reader search may carry besides kind; undefined when kind names no reader. */
export function readerArgumentFields(kind: unknown): string[] | undefined {
  return isReaderKind(kind) ? Object.keys(READER_CONTRACTS[kind].args.shape) : undefined;
}
