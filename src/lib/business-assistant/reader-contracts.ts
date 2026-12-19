import { z } from "zod";
import { CALCULATOR_SPECS, CALCULATORS } from "@/lib/calculations";
import { BOOKING_STATUSES, CHANNELS, COMPARES, COUNTRY_FILTER, DIMENSIONS, FILTERS, MAX_DAYS, MAX_LIMIT, METRIC_KEYS, METRICS, ORDER_STATUS_FILTER, PERIODS, QUESTION_STATUSES, SORTS } from "./analytics/catalog";

/**
 * The argument contract of each Step 1a reader: its kind, the workspace module it needs, one sentence the planner reads
 * to choose it, and the Zod schema of its arguments. This is the one source of a reader's arguments: readProposal accepts
 * exactly these keys for a reader search (model.ts), runSearch checks the values against the schema, and the planner's
 * catalog is generated from it (readers.ts). No server code here, so the client-side proposal reader can import it.
 */
const optionalUuid = z.uuid().optional();

/**
 * The analytics reader's query (Step 1b, analytics/catalog.ts). Every value arrives as a string from the planner and is
 * checked here: enums from the catalog, numbers and dates typed, and the combinations the chosen metric allows (its
 * dimensions and filters, the arguments its period needs). The period itself is resolved at read time, in the
 * business's time zone; nothing here names a business.
 */
const analyticsFields = {
  metric: z.enum(METRIC_KEYS),
  period: z.enum(PERIODS),
  days: z.coerce.number().int().min(1).max(MAX_DAYS).optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  compare: z.enum(COMPARES).optional(),
  group_by: z.enum(DIMENSIONS).optional(),
  sort: z.enum(SORTS).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  status: z.enum(ORDER_STATUS_FILTER).optional(),
  product_id: optionalUuid, customer_id: optionalUuid,
  channel: z.enum(CHANNELS).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  question_status: z.enum(QUESTION_STATUSES).optional(),
  booking_status: z.enum(BOOKING_STATUSES).optional(),
  country: z.string().regex(COUNTRY_FILTER).optional(),
};
export type AnalyticsArgs = z.output<z.ZodObject<typeof analyticsFields>>;
const analyticsArgs = z.strictObject(analyticsFields).superRefine((a, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (a.period === "last_n_days" ? a.days === undefined : a.days !== undefined) issue("days", a.period === "last_n_days" ? "last_n_days needs days" : "days is only for last_n_days");
  if (a.period === "range" ? !a.from || !a.to : a.from !== undefined || a.to !== undefined) issue("from", a.period === "range" ? "range needs from and to (YYYY-MM-DD, both included)" : "from and to are only for range");
  const def = METRICS[a.metric];
  if (def.status !== "available") return;
  if (a.group_by && !(def.dimensions as readonly string[]).includes(a.group_by)) {
    // Which metrics do group so, from the catalog: the planner can choose one of them instead of giving up.
    const others = METRIC_KEYS.filter(k => { const m = METRICS[k]; return m.status === "available" && (m.dimensions as readonly string[]).includes(a.group_by!); });
    issue("group_by", `${a.metric} groups by ${def.dimensions.join("|") || "nothing"}; metrics that group by ${a.group_by}: ${others.join("|") || "none"}`);
  }
  if ((a.sort || a.limit) && !a.group_by) issue("sort", "sort and limit rank groups: give group_by");
  for (const filter of FILTERS) if (a[filter] !== undefined && !(def.filters as readonly string[]).includes(filter)) issue(filter, `${a.metric} filters by ${def.filters.join("|") || "nothing"}`);
});

/** Phase 4b calculation reader (calculation-reader.ts, lib/calculations): a closed calculator list and typed numbers. */
const calcNumber = z.coerce.number().finite().optional();
const calculationArgs = z.strictObject({ calculator: z.enum(CALCULATORS), product_id: optionalUuid, currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  price: calcNumber, percent: calcNumber, cost: calcNumber, target: calcNumber, achieved: calcNumber, average_order: calcNumber, unit_price: calcNumber, quantity: calcNumber })
  .superRefine((a, ctx) => {
    const allowed = Object.keys(CALCULATOR_SPECS[a.calculator].inputs);
    for (const key of ["price", "percent", "cost", "target", "achieved", "average_order", "unit_price", "quantity"] as const)
      if (a[key] !== undefined && !allowed.includes(key)) ctx.addIssue({ code: "custom", path: [key], message: `${a.calculator} takes ${allowed.join("|")}` });
    if (a.product_id && !(allowed.includes("price") || allowed.includes("unit_price"))) ctx.addIssue({ code: "custom", path: ["product_id"], message: `${a.calculator} has no price to read` });
  });

/**
 * The per-business switches (businesses columns, off by default, set by a platform admin at Bizneset → Lejet) a reader
 * needs. The reader enforces its own switch when it reads; the planner's catalog says the same before it chooses
 * (readerCatalog), from the businesses row the turn already reads (report-surface.ts assistantDisplay).
 */
export const READER_SWITCHES = ["assistant_analytics", "attention_findings", "attention_understanding", "proactive_actions", "learning_reflection"] as const;
export type ReaderSwitch = (typeof READER_SWITCHES)[number];
/** Each switch as read for this business; null when the row could not be read (unverified, not off). */
export type ReaderSwitches = Record<ReaderSwitch, boolean> | null;

export const READER_CONTRACTS = {
  follow_up: { module: "inbox", about: "What needs the owner's attention now, as the Home follow-ups show it: waiting customers, stalled orders, unanswered questions, drafts to review; each with since when.",
    args: z.strictObject({}) },
  discovery: { switch: "attention_findings", module: "inbox", about: "Recurring patterns and hypotheses found across customer conversations by the discovery runs, with how many customers support each and how many quotes contradict it, the window read, and whether the latest run still saw it. AI findings, not statistics. Findings can share customers: never add their support counts; customersAcrossFindings, when given, counts each customer once, and exact false makes a count a lower bound (say at least).",
    args: z.strictObject({ status: z.enum(["observed", "unobserved", "not_observed"]).optional() }) },
  understanding: { switch: "attention_understanding", module: "inbox", about: "The stored AI readings of follow-up cases (what the case needs and why, or what evidence is missing): this person's own and the business's automatic ones, newest per case; optionally for one conversation id.",
    args: z.strictObject({ conversation_id: optionalUuid }) },
  action_outcome: { switch: "proactive_actions", module: "inbox", about: "Steps the Assistant proposed from follow-ups, discoveries or lessons in the last 90 days: the owner's decision, whether it ran, and its measured outcome once stored (improved means the situation changed after it, not that it caused it).",
    args: z.strictObject({ state: z.enum(["proposed", "executed", "uncertain", "rejected", "expired", "failed"]).optional() }) },
  experience: { switch: "learning_reflection", module: "inbox", about: "Counts over the last 90 days of what the business's own history recorded: proposed steps and the owner's decisions, their measured outcomes, feedback on readings and notices, discoveries and continuations, each labelled worked, did_not_help, failed, mixed or uncertain by arithmetic (correlation only).",
    args: z.strictObject({}) },
  lesson: { switch: "learning_reflection", module: "inbox", about: "The weekly reflection's lessons from the last 60 days (what the history suggests, its uncertainty, the change it proposes) and whether the owner accepted or dismissed each, with the latest reflection run.",
    args: z.strictObject({ state: z.enum(["open", "accepted", "dismissed"]).optional() }) },
  order_detail: { module: "orders", about: "One order in full by its id or number: its products and quantities, totals, where it is now (Agjenti's status and what it proves, the business website's status, the courier's parcel and tracking history), where it is delivered (city and country; never the address or phone) and every recorded change.",
    args: z.strictObject({ order_id: optionalUuid, order_number: z.coerce.number().int().positive().optional() })
    .refine(a => Boolean(a.order_id) !== Boolean(a.order_number), "exactly one of order_id, order_number") },
  product_detail: { module: "products", about: "One product of the business in full by its id (from a product search or the page): its price in every currency (a range when its variants differ) and each variant's own price, status, availability and stock, and over the last 30 days the units ordered (orders placed) and the distinct customers the agent showed it to, who pointed at it themselves, or who began ordering it, each with since when it is recorded.",
    args: z.strictObject({ product_id: z.uuid() }) },
  customer_detail: { limitedWithout: { switch: "assistant_analytics", part: "the customer's orders and their value are not read" }, module: "customers", about: "One customer of the business by id (from a customer search): the record (name, channels, since when), which contact details they gave themselves (never the values), and their orders placed over the last year with the value per currency.",
    args: z.strictObject({ customer_id: z.uuid() }) },
  conversation_detail: { module: "inbox", about: "One customer conversation by its id (from a conversation search by the customer's name or @username, or the conversation the owner has open): who it is with (name, @username, channel, status, whether a saved customer) and its newest messages oldest first, each with who wrote it (klienti: the customer's own words, customer_declared; biznesi: the business's people; agjenti: the customer agent) and when. Read it to say what a customer asks, wants or said.",
    args: z.strictObject({ conversation_id: z.uuid() }) },
  fulfillment: { module: "orders", about: "The business's delivery and payment as stored now (Porositë → Cilësimet → Dorëzimi dhe pagesa). Its first fact is the index: the revision, who manages it (the business's website, then it is changed there), and every delivery method and payment with its id, kind, label and whether active. The next facts are each method's details (fee mode, fees, free-above amount, other-currency fees, zones with their ids, the fields it asks, the payment ids it accepts, eta, notes) and the payments' instructions, whole. Read it to say what delivery costs or how customers pay, and always before proposing fulfillment.manage, whose base_revision is this revision.",
    args: z.strictObject({}) },
  workflow: { module: "agents", about: "The process the customer agent follows now, as steps and branches: the business's own published workflow when it runs, else the automatic process built from its products, services and settings; optionally one flow by id.",
    args: z.strictObject({ flow: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).optional() }) },
  readiness: { module: "agents", about: "What the automatic process can do for customers now (take orders, tell order status, book, change bookings, hand off to staff), each ready or not and what is missing in the business's own words.",
    args: z.strictObject({}) },
  calculation: { limitedWithout: { switch: "assistant_analytics", part: "a target cannot read this month's order value: ask the owner for it" }, module: "*", about: "A hypothetical business calculation computed exactly by the server, never by you: discount (price, percent: discount amount and discounted price), margin (price, cost: gross profit per unit and gross margin, not net), target (target, optionally achieved, average_order, unit_price: what remains and how many more orders or units), quote (quantity, unit_price, optional percent: subtotal, discount, total). With product_id the product's stored price is used (never a number you type for it); a target reads this month's order value itself. Give the owner's own numbers and one currency; a cost or target the owner did not give is asked for, never assumed. Nothing is changed by a calculation.",
    args: calculationArgs },
  analytics: { switch: "assistant_analytics", module: "*", about: "Exact business numbers over a period, computed by the server from all records: counts, sums per currency, averages, time series, groups, rankings and the change against an earlier period. Choose one metric from the analytics metrics list (what it means, how it may be grouped and filtered) and one period; a metric marked unavailable is not recorded and has no proxy.",
    args: analyticsArgs },
} as const satisfies Record<string, { module: string; about: string; switch?: ReaderSwitch; limitedWithout?: { switch: ReaderSwitch; part: string }; args: z.ZodType<object> & { shape?: Record<string, unknown> } }>;

export type ReaderKind = keyof typeof READER_CONTRACTS;
export const isReaderKind = (kind: unknown): kind is ReaderKind => typeof kind === "string" && Object.hasOwn(READER_CONTRACTS, kind);
/** The argument keys a reader search may carry besides kind; undefined when kind names no reader. */
export function readerArgumentFields(kind: unknown): string[] | undefined {
  return isReaderKind(kind) ? Object.keys(kind === "analytics" ? analyticsFields : (READER_CONTRACTS[kind].args as z.ZodObject).shape) : undefined;
}
