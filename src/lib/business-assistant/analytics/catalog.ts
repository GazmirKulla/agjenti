/**
 * Step 1b: the server-owned metric catalog of the Assistant's analytics reader. Each entry is a reviewed business
 * definition: what it means, where it is read, the module it needs, how it may be grouped and filtered, its unit, when
 * its result is incomplete and what it leaves out. The model chooses a key from this list; it never writes the
 * calculation. Each available metric has exactly one SQL source in the assistant_analytics function
 * (supabase/migrations/20261218120000_assistant_analytics.sql) and a golden test against independent SQL.
 *
 * Orders follow docs/research/assistant-generative-ui-audit.md §19.4: orders placed and their stated value are not
 * payment collected, fulfilment or realized revenue. The two concepts with no authoritative record are listed as
 * unavailable, so a question about them gets an honest "not recorded" instead of a proxy.
 *
 * Step 1c (§19.20) adds what customers ask and show interest in, kept apart from what they order: customers who asked
 * each unanswered question, and customers who showed buying interest (the customer agent's reading). Interest is never
 * a sale, a customer is counted once however many messages, and the product a customer asked about is not recorded, so
 * product interest and interest-to-order conversion per product are unavailable rather than estimated.
 *
 * No server code: reader-contracts.ts imports the keys for the argument contract, which the client can import.
 */

/** Periods and comparisons a query may ask for; resolved by periods.ts in the business time zone. */
export const PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "last_n_days", "range"] as const;
export type PeriodKind = (typeof PERIODS)[number];
export const COMPARES = ["none", "previous_period", "previous_elapsed"] as const;
export type Compare = (typeof COMPARES)[number];
export const SORTS = ["value_desc", "value_asc"] as const;
export const MAX_DAYS = 366, MAX_LIMIT = 20, DEFAULT_LIMIT = 10;

/** Ways to group a metric. Time buckets are calendar days, ISO weeks (Monday) and months in the business time zone. */
export const DIMENSIONS = ["day", "week", "month", "status", "product", "customer", "channel", "currency", "customer_kind", "question_status", "booking_status", "question", "lead_status"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const TIME_DIMENSIONS = ["day", "week", "month"] as const satisfies readonly Dimension[];
export const isTimeDimension = (d: Dimension | undefined): d is (typeof TIME_DIMENSIONS)[number] => (TIME_DIMENSIONS as readonly string[]).includes(d ?? "");

/** Filters a query may carry, each with one value checked by the server (an id must belong to this business). */
export const FILTERS = ["status", "product_id", "customer_id", "channel", "currency", "question_status", "booking_status", "lead_status"] as const;
export type Filter = (typeof FILTERS)[number];

/** Order statuses an analytics query may name (orders.status, src/lib/orders/status.ts). draft and failed are never orders placed. */
export const COUNTED_ORDER_STATUSES = ["confirmed", "submitted"] as const;
export const ORDER_STATUS_FILTER = ["confirmed", "submitted", "pending_reconciliation"] as const;
export const CHANNELS = ["instagram", "whatsapp", "panel", "none"] as const;
export const QUESTION_STATUSES = ["open", "answered", "dismissed"] as const;
export const BOOKING_STATUSES = ["pending", "confirmed", "cancelled"] as const;
/** What followed a conversation's buying interest (conversations.lead_status, src/lib/leads/model.ts). */
export const LEAD_STATUSES = ["new", "contacted", "won", "lost"] as const;

/**
 * count: a number of records. money: an amount in one currency, never added across currencies.
 * money_average: an amount per record, per currency. quantity: units of a product as stored on the order line.
 */
export type Unit = "count" | "money" | "money_average" | "quantity";
/** How a value is formed from the rows: added (groups add up to the total), distinct customers, or a ratio of two sums. */
export type Aggregation = "count" | "sum" | "distinct" | "ratio";

export type AvailableMetric = {
  status: "available";
  /** Owner-facing name (Albanian), used for datasets and source labels. */
  label: string;
  /** One sentence for the planner: what the number is and what it is not. */
  about: string;
  /** Workspace module that must be on (Access.modules, the panel's own gate). */
  module: string;
  /** Table and rows read: documentation for review, not executed. */
  source: string;
  unit: Unit;
  aggregation: Aggregation;
  dimensions: readonly Dimension[];
  filters: readonly Filter[];
  /** True when the values of the groups of a non-time dimension add up to the total (per currency for money). */
  additive: boolean;
  /** What makes a result incomplete; the reader reports each one it finds. */
  completeness: string;
  /**
   * How the counted rows come to be: records (written by the system or staff when the thing happened) or ai_reading
   * (the customer agent's reading of messages: an interpretation, not a verified fact).
   */
  evidence: "records" | "ai_reading";
  /** Rows left out on purpose. */
  exclusions: string;
};
export type UnavailableMetric = { status: "unavailable"; label: string; about: string; reason: "not_recorded"; why: string };
export type MetricDef = AvailableMetric | UnavailableMetric;

const ORDER_EXCLUSIONS = "draft (not an order yet) and failed (the business's order system refused it) are left out and only counted as excluded; pending_reconciliation (sent without a clear answer) is reported apart and never added to the total unless the query filters status pending_reconciliation.";
const TIME = ["day", "week", "month"] as const;

export const METRICS = {
  "orders.count": {
    status: "available", label: "Porosi të bëra", module: "orders", unit: "count", aggregation: "count", additive: true,
    about: "Number of orders placed (created) in the period: confirmed or forwarded to the business's order system. Placed, not paid, shipped or delivered.",
    source: "orders.created_at in the period, status confirmed or submitted; channel from the order's conversation.",
    dimensions: [...TIME, "status", "customer", "channel", "currency"], filters: ["status", "customer_id", "channel", "currency"],
    evidence: "records", completeness: "In-progress period (it ends after now); orders awaiting reconciliation reported apart.", exclusions: ORDER_EXCLUSIONS,
  },
  "orders.value": {
    status: "available", label: "Vlera e porosive", module: "orders", unit: "money", aggregation: "sum", additive: true,
    about: "Sum of the stated totals of orders placed in the period, separately per currency (every result is already split by currency, one part each; with delivery fee, after discount, as the order states). Order value, not money collected and not realized revenue.",
    source: "orders.total_amount per orders.currency, same orders as orders.count.",
    dimensions: [...TIME, "status", "customer", "channel"], filters: ["status", "customer_id", "channel", "currency"],
    evidence: "records", completeness: "Orders without a stated total are counted as without value and left out of the sum; in-progress period.", exclusions: ORDER_EXCLUSIONS,
  },
  "orders.average": {
    status: "available", label: "Vlera mesatare e porosisë", module: "orders", unit: "money_average", aggregation: "ratio", additive: false,
    about: "Average stated total per order placed in the period, per currency: the sum of totals divided by the number of orders that state a total in that currency.",
    source: "sum(orders.total_amount) / count of orders with a total, per currency, same orders as orders.count.",
    dimensions: [...TIME, "status", "channel"], filters: ["status", "customer_id", "channel", "currency"],
    evidence: "records", completeness: "No orders with a total in a currency: no average (never zero).", exclusions: ORDER_EXCLUSIONS,
  },
  "items.units": {
    status: "available", label: "Njësi të porositura", module: "orders", unit: "quantity", aggregation: "sum", additive: true,
    about: "Units ordered per product in orders placed in the period (quantities on the order lines). Units ordered, not delivered or sold-and-paid.",
    source: "order_items.quantity of the orders counted by orders.count, grouped by order_items.product_id.",
    dimensions: [...TIME, "product"], filters: ["status", "product_id", "customer_id", "channel"],
    evidence: "records", completeness: "Orders without recorded lines (older orders) are counted as without lines; lines without a product are grouped as unlinked.", exclusions: ORDER_EXCLUSIONS,
  },
  "items.value": {
    status: "available", label: "Vlera e produkteve në porosi", module: "orders", unit: "money", aggregation: "sum", additive: true,
    about: "Value of the order lines per product (quantity × the unit price recorded on the line when it was written) in orders placed in the period, per currency (every result is already split by currency, one part each). Before order discounts and without delivery fees, so it does not add up to order value; an order's discount or delivery is never spread over its products. Not money collected.",
    source: "order_items.quantity * order_items.unit_amount, only for lines whose amount is in the order's currency (order_items.unit_currency, or for older lines no currency switch by the website); same lines as items.units. Never converted between currencies; today's catalog prices are not read.",
    dimensions: [...TIME, "product"], filters: ["status", "product_id", "customer_id", "channel", "currency"],
    evidence: "records", completeness: "Orders without recorded lines, lines without a unit price and lines priced in another currency than their order (the website priced the order again) are counted apart and left out: the value is then a lower bound, and the units of those lines are still in items.units.", exclusions: ORDER_EXCLUSIONS,
  },
  "customers.new": {
    status: "available", label: "Klientë të rinj", module: "customers", unit: "count", aggregation: "count", additive: true,
    about: "Customers first recorded in the period (their first contact with the business through a connected channel), whether or not they ordered.",
    source: "customers.created_at in the period, archived customers included (they were new then).",
    dimensions: [...TIME], filters: [],
    evidence: "records", completeness: "In-progress period.", exclusions: "None.",
  },
  "customers.ordering": {
    status: "available", label: "Klientë me porosi", module: "orders", unit: "count", aggregation: "distinct", additive: true,
    about: "Distinct customers who placed an order in the period; customer_kind splits them into first_time (no earlier order placed) and returning (an order placed before the period). The customers themselves, by name with their orders, are orders.count grouped by customer.",
    source: "distinct orders.customer_id of the orders counted by orders.count; returning when the customer has a counted order before the period start.",
    dimensions: ["customer_kind"], filters: ["status", "channel", "currency"],
    evidence: "records", completeness: "Orders without a customer are reported apart; a customer counts once however many orders.", exclusions: ORDER_EXCLUSIONS,
  },
  "messages.inbound": {
    status: "available", label: "Mesazhe hyrëse", module: "inbox", unit: "count", aggregation: "count", additive: true,
    about: "Messages customers sent to the business in the period, on every connected channel.",
    source: "messages with direction inbound and source customer, channel from their conversation.",
    dimensions: [...TIME, "channel"], filters: ["channel"],
    evidence: "records", completeness: "In-progress period.", exclusions: "Messages written by the agent or staff.",
  },
  "questions.asked": {
    status: "available", label: "Pyetje pa përgjigje nga njohuritë", module: "knowledge", unit: "count", aggregation: "count", additive: true,
    about: "Customer questions the agent's knowledge could not answer, recorded in the period; question_status open means still waiting for the owner now.",
    source: "knowledge_requests.created_at in the period; status as it is now (open, answered, dismissed).",
    dimensions: [...TIME, "question_status"], filters: ["question_status"],
    evidence: "records", completeness: "Recorded since questions are kept (coveredFrom); status is the current one, not the one at the end of the period.", exclusions: "None.",
  },
  "questions.customers": {
    status: "available", label: "Klientë që pyetën", module: "knowledge", unit: "count", aggregation: "distinct", additive: false,
    about: "Distinct customers who asked a question the business's knowledge could not answer, in the period. Grouped by question it shows how many different customers asked each one (what customers keep asking, where knowledge is missing); n is the conversations. Not an order and not lost revenue.",
    source: "knowledge_request_conversations.created_at in the period (one row per question and conversation) with knowledge_requests; a customer is the conversation's customer, else its channel participant.",
    dimensions: [...TIME, "question", "question_status", "channel"], filters: ["question_status", "channel"], evidence: "records",
    completeness: "Recorded since questions are kept (coveredFrom). A new conversation is joined to an open question by the customer agent's reading, so the same need can also appear as separate questions (especially after one is answered); status is the current one.",
    exclusions: "Questions the agent answered from the business's knowledge (they are not recorded as questions).",
  },
  "interest.customers": {
    status: "available", label: "Klientë me interes blerjeje", module: "inbox", unit: "count", aggregation: "distinct", additive: false,
    about: "Distinct customers whose conversation the customer agent last marked as showing buying interest (price, availability, how to order) in the period, with lead_status for what followed: won (an order or booking was placed for that conversation or customer), new and contacted (none yet), lost. The agent's reading, not a sale, and not tied to a product.",
    source: "conversations.lead_at (latest buying interest) in the period and lead_status now; a customer is the conversation's customer, else its channel participant.",
    dimensions: [...TIME, "lead_status", "channel"], filters: ["lead_status", "channel"], evidence: "ai_reading",
    completeness: "Only each conversation's latest interest is kept, so a past period misses conversations that showed interest again later (a lower bound). Read by the model since coveredFrom; earlier periods are not covered. won says an order or booking followed, not that the interest caused it.",
    exclusions: "Archived customers; conversations never marked with interest.",
  },
  "bookings.created": {
    status: "available", label: "Rezervime të bëra", module: "bookings", unit: "count", aggregation: "count", additive: true,
    about: "Bookings made (recorded) in the period, by their current status.",
    source: "bookings.created_at in the period.",
    dimensions: [...TIME, "booking_status"], filters: ["booking_status"],
    evidence: "records", completeness: "Status is the current one.", exclusions: "None; cancelled bookings are included and can be filtered.",
  },
  "bookings.scheduled": {
    status: "available", label: "Rezervime të planifikuara", module: "bookings", unit: "count", aggregation: "count", additive: true,
    about: "Bookings whose appointment starts in the period (may lie in the future), by their current status.",
    source: "bookings.starts_at in the period.",
    dimensions: [...TIME, "booking_status"], filters: ["booking_status"],
    evidence: "records", completeness: "Status is the current one; a future period counts appointments booked so far.", exclusions: "None; cancelled bookings are included and can be filtered.",
  },
  "products.presented": {
    status: "available", label: "Produkte që Agjenti u paraqiti klientëve", module: "products", unit: "count", aggregation: "distinct", additive: false,
    about: "Distinct customers to whom the agent showed each product in its replies (a catalog reference the server put in the reply). The agent's act, not the customer's interest and not a sale; n is the turns.",
    source: "product_interest_events kind presented, recorded when the turn was committed; a customer is the conversation's customer, else its channel participant.",
    dimensions: [...TIME, "product", "channel"], filters: ["product_id", "channel"], evidence: "records",
    completeness: "Recorded since coveredFrom (no history before it). A product deleted since is grouped as unlinked.", exclusions: "Products named only in message text.",
  },
  "products.referenced": {
    status: "available", label: "Produkte që klientët i treguan", module: "products", unit: "count", aggregation: "distinct", additive: false,
    about: "Distinct customers who pointed at each product themselves: shared the business's own post, replied to its story or quoted a product photo, matched by id. A sign of attention, not a sale; a product only named in words is not counted.",
    source: "product_interest_events kind referenced (matched by id only); with_interest when the same turn carried the agent's reading of buying interest.",
    dimensions: [...TIME, "product", "channel"], filters: ["product_id", "channel"], evidence: "records",
    completeness: "Recorded since coveredFrom, and only where the business's references switch reads stories, replies and ads (otherwise shared posts only).", exclusions: "Products named only in message text.",
  },
  "products.requested": {
    status: "available", label: "Produkte që klientët nisën t’i porosisin", module: "products", unit: "count", aggregation: "distinct", additive: false,
    about: "Distinct customers who began ordering each product in a conversation with the agent (an order process started for it). The agent's reading of the request, checked against the catalog; not an order placed: placed orders and units are orders.count, items.units, customers.ordering.",
    source: "product_interest_events kind requested: an order process instance whose product is new in the turn.",
    dimensions: [...TIME, "product", "channel"], filters: ["product_id", "channel"], evidence: "ai_reading",
    completeness: "Recorded since coveredFrom; orders taken by staff or the website without the agent are not here (they are in orders).", exclusions: "Orders placed (see orders.*, items.*).",
  },
  "interest.products": {
    status: "unavailable", label: "Interes për produkte nga fjalët e klientit", reason: "not_recorded",
    about: "Products a customer only named or described in words, and inquiry-to-order conversion per product.",
    why: "A product named only in a customer's words is not recorded (reading it would need a model; names are never matched as text), and no rate between interest and orders is computed. Recorded instead: products.presented, products.referenced and products.requested; ordered products in items.units.",
  },
  "payments.collected": {
    status: "unavailable", label: "Pagesa të arkëtuara", reason: "not_recorded",
    about: "Money actually collected from customers.",
    why: "Orders carry no payment record: Agjenti does not know whether or when an order was paid.",
  },
  "revenue.realized": {
    status: "unavailable", label: "Të ardhura të realizuara", reason: "not_recorded",
    about: "Revenue realized from delivered and paid orders.",
    why: "Needs confirmed delivery and collected payment per order; payment is not recorded and delivery only partly (website or courier status).",
  },
} as const satisfies Record<string, MetricDef>;

export type MetricKey = keyof typeof METRICS;
export const METRIC_KEYS = Object.keys(METRICS) as [MetricKey, ...MetricKey[]];
export const metricDef = (key: MetricKey): MetricDef => METRICS[key];
export const isAvailable = (def: MetricDef): def is AvailableMetric => def.status === "available";
