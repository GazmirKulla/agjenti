/** Server-owned process state. Model observations cannot supply identities, policies or receipts. */
export type Value = string | number | boolean | string[];
export type Field = {
  source?: "customer" | "server";
  id: string;
  subject: string;
  label: string;
  /** place: a place id of src/lib/places (the customer's city or village, placed by the reading; checked by the server). */
  type: "text" | "email" | "phone" | "number" | "boolean" | "date" | "time" | "choice" | "choices" | "reference" | "photo" | "place";
  required: boolean;
  options?: string[];
  /** Choice fields: the option that covers every answer none of the other options names (a delivery zone for every
   * other place). The reading picks it from the customer's answer instead of asking them to choose a label. */
  otherOption?: string;
  min?: number;
  max?: number;
  /** Number fields: the value is a whole multiple of this (0.001 allows three decimals). */
  step?: number;
};
export type Step =
  | { id: string; kind: "collect"; fieldId: string; prompt?: string; next: string }
  | { id: string; kind: "condition"; fieldId: string; operator: "present" | "equals"; value?: Value; yes: string; no: string }
  | { id: string; kind: "semantic_condition"; predicate: string; yes: string; no: string }
  | { id: string; kind: "confirm"; fieldIds: string[]; requiredFieldIds?: string[]; yes: string; no: string; label: string }
  | { id: string; kind: "inform"; next: string }
  | { id: string; kind: "resolve"; fieldIds: string[]; next: string }
  | { id: string; kind: "effect"; tool: string; toolVersion: number; inputs: Record<string, string>; next: string; failed: string }
  | { id: string; kind: "message"; text: string; next: string }
  | { id: string; kind: "wait"; eventType: string; timeoutMs: number; next: string; expired: string }
  | { id: string; kind: "end" | "handoff"; label: string };
export type ProcessDefinition = {
  policyKey?: string;
  collection?: { domain: "order" | "service" | "booking"; revision: number; profileFields: string[] };
  /** The business's active delivery and payment, from which the checkout's questions and fee were built. */
  fulfillment?: import("@/lib/fulfillment/model").FulfillmentConfig;
  id: string;
  versionId: string;
  businessId: string;
  name: string;
  purpose: string;
  offerPolicy: "on_request" | "when_relevant";
  entry: string;
  fields: Field[];
  steps: Step[];
};
export type Fact = { value: Value; subject: string; fieldId: string; revision: number; eventId: string; evidence: string;
  /** For a photo answer: the conversation photos (`messageId:index`) the customer sent to that question, recorded by the server. */
  media?: string[] };
export type InstanceStatus = "running" | "waiting_input" | "waiting_approval" | "waiting_event" | "waiting_effect" | "suspended" | "handoff" | "completed" | "cancelled" | "failed";
export type Wait = {
  id: string;
  instanceId: string;
  stepId: string;
  kind: "field" | "approval" | "event";
  fieldId?: string;
  /** Asked in the same question as fieldId: the other details of the customer the order still needs. */
  alsoAsked?: string[];
  eventType?: string;
  expiresAt: number;
  /** Confirmed by transport, never inferred from prose or proposed by the model. */
  presentedAt?: number;
  factDigest: string;
  /** The staff's records (staff-records.ts) this review showed; an agreement counts only if it showed all there are. */
  staffRecords?: string[];
};
export type Approval = { waitId: string; stepId: string; fieldIds: string[]; factDigest: string; eventId: string; expiresAt: number;
  /** The staff's records the approved review showed, and since when records count (staff-records.ts): rechecked before dispatch. */
  staffRecords?: string[]; staffSince?: number };
export type Instance = {
  productWorkflow?: { productId: string; workflowId: string | null; versionId: string | null };
  policyKey?: string;
  confirmedReviews?: Approval[];
  id: string;
  definitionId: string;
  versionId: string;
  stepId: string;
  status: InstanceStatus;
  suspendedStatus?: InstanceStatus;
  /** Which this instance was, counting the conversation's instances as they were started (1, 2, …). */
  started?: number;
  /** When it was started (ms), for the staff's records made since (staff-records.ts). */
  startedAt?: number;
  facts: Record<string, Fact>;
  visited?: string[];
  skippedFields?: Record<string, { eventId: string; evidence: string }>;
  /**
   * Values withdrawn because the customer deleted the message they came from (field id → digest of the value). The
   * same value is taken again only when the customer writes it in the current message, never rebuilt from history
   * (an earlier summary of the agent still shows it). Cleared once the field gets a value again.
   */
  withdrawnValues?: Record<string, string>;
  wait?: Wait;
  approval?: Approval;
  action?: Action;
  /** Latest durable receipt per authored effect step, preserved across later effects. */
  results?: Record<string, { actionId: string; tool: string; status: Action["status"]; output: Record<string, Value> }>;
  /** The basket's checkout of an order flow, started by the server (never by a model command). */
  checkout?: true;
  lastError?: string;
};
export type Action = {
  id: string;
  instanceId: string;
  stepId: string;
  tool: string;
  toolVersion: number;
  input: Record<string, Value>;
  inputDigest: string;
  approvalWaitId?: string;
  approval?: Approval;
  status: "prepared" | "running" | "succeeded" | "simulated" | "failed" | "unknown";
  output?: Record<string, Value>;
};
export type Offer = { id: string; definitionId: string; versionId: string; expiresAt: number; presentedAt?: number };
export type ProfileMemory = Partial<Record<"name" | "phone" | "email" | "city" | "address", { value: string; type: "text" | "email" | "phone" }>>;
export type CatalogPresentation = {
  businessId: string;
  kind: "product" | "service";
  sourceTurn: string;
  expiresAt: number;
  replyDigest: string;
  entities: { id: string; displayOrder: number }[];
};
export type HistoryEntry = { role: "user" | "assistant"; content: string; at?: number; closed?: true; author?: import("@/lib/workflows/guidance").MessageAuthor };
export type Snapshot = {
  retrieval?: import("@/lib/catalogs/ranking").CatalogContext;
  catalogPresentation?: CatalogPresentation;
  profileMemory?: ProfileMemory;
  handoffRequested?: boolean;
  /** Recent turns. `at` (ms) is when the server stored the turn; `closed` marks the reply of a turn in which a
   * process ended, so earlier customer messages no longer belong to the request in progress. */
  history?: HistoryEntry[];
  pendingTurn?: { eventId: string; messageDigest: string; closure?: true; availabilityQuery?: AvailabilityQuery; notices: RuntimeNotice[] };
  /** The customer's messages in a row whose reading the server refused, and the last refusal's code; cleared by a
   * reading it accepts. Several in a row mean the agent cannot move this conversation on by itself. */
  refusedReadings?: { count: number; reason: string };
  /** Test mode only: the questions this test conversation left for the owner, as a live chat links them in the
   * database (knowledge_request_conversations). Nothing is written and no owner is told. */
  simulatedKnowledgeRequests?: { id: string; question: string; acknowledged: boolean }[];
  /** Test mode only: the photos sent in this test conversation, as a live chat keeps them with its messages. */
  simulatedPhotos?: CustomerPhoto[];
  /** The customer's requests, open and recently closed (asks.ts); absent in older snapshots, read as none. */
  asks?: StoredAsk[];
  schemaVersion: 4;
  mode: "live" | "test";
  businessId: string;
  conversationId: string;
  revision: number;
  instances: Record<string, Instance>;
  offers: Record<string, Offer>;
  focusId: string | null;
};
export type CustomerCommand =
  | { kind: "offer"; definitionId: string; versionId: string; evidence: string }
  | { kind: "start"; definitionId: string; versionId: string; evidence: string; initialFacts: FactInput[] }
  | { kind: "accept_offer"; offerId: string; evidence: string; initialFacts: FactInput[] }
  | { kind: "decline_offer"; offerId: string; evidence: string }
  | { kind: "facts"; instanceId: string; values: FactInput[] }
  | { kind: "approve" | "decline"; instanceId: string; waitId: string; evidence: string;
    /** approve: the customer's own words of every condition they set on agreeing; an empty list states there is none.
     * A quoted condition holds the approval (asks.ts); the reading must state it either way. */
    conditions?: string[] }
  | { kind: "skip_field"; instanceId: string; waitId: string; evidence: string }
  /** Photos the customer sent in this request, by the ids the server offered (offeredPhotos), given to a photo field. */
  | { kind: "use_photo"; instanceId: string; fieldId: string; photos: string[]; evidence: string }
  | { kind: "suspend" | "resume" | "cancel"; instanceId: string; evidence: string };
/** A photo the customer sent (`messageId:index`), when, and the words sent with it; read by the server, never by a model. */
export type CustomerPhoto = { id: string; at: number; text?: string };
export type ConditionObservation = { definitionId: string; versionId: string; instanceId: string | null; stepId: string; outcome: "yes" | "no" | "unclear"; evidence: string };
/** The interpretation's reading that the customer needs a person: unhappy, complaining, or not being helped; with a quote from the message. */
export type Escalation = { reason: "dissatisfied" | "complaint" | "not_helped"; severity: "mild" | "serious"; evidence: string };
/** The reading that the customer needs the business's staff: they ask for a person, or want something done that only the
 * staff can do (with a quote of their words). A question the business's information does not answer is neither. */
export type StaffNeed = { kind: "person_requested" | "staff_action"; evidence: string };
/** The interpretation's reading that the customer shows buying interest (price, availability, wanting to be contacted, wanting to buy or book), with a short summary and a quote from the message. */
export type Interest = { kind: "price" | "availability" | "contact" | "purchase"; summary: string; evidence: string };
export type AvailabilityQuery = { definitionId: string; versionId: string; serviceId: string; date: string | null; evidence: string };
/** One request of the customer's message as the reading found it (asks.ts): a question, a condition on agreeing, a need
 * for staff, a change after something was done, or the withdrawal of an earlier one (sameAs names it). waitId: the
 * pending agreement it concerns. sameAs: an open ask it repeats. supersedes: an open ask it replaces. */
export type AskReading = { kind: "info" | "condition" | "staff" | "change_after_effect" | "withdrawn"; question: string; evidence: string;
  waitId: string | null; sameAs: string | null; supersedes: string | null;
  /** An info ask whether the stock covers a quantity of a catalog product: the server answers it from the count. */
  stock?: { productId: string; quantity: number } | null };
/** An ask the server keeps: closed ones keep only their id, kind and outcome. */
export type StoredAsk = { id: string; kind: Exclude<AskReading["kind"], "withdrawn">; status: "open" | "waiting_owner" | "answered" | "superseded" | "withdrawn" | "expired";
  createdAt: number; closedAt?: number; question?: string; waitId?: string; supersededBy?: string; stock?: { productId: string; quantity: number } };
export type Observation = { asks?: AskReading[]; availabilityQuery?: AvailabilityQuery; revision: number; commands: CustomerCommand[]; conditions?: ConditionObservation[]; needsClarification: boolean; closure?: { evidence: string }; escalation?: Escalation; staffNeed?: StaffNeed; interest?: Interest };
export type FactInput = { fieldId: string; value: Value; evidence: string };
export type CustomerEvent = { id: string; businessId: string; conversationId: string; message: string; actor: "customer" };
export type RuntimeEvent = { id: string; businessId: string; conversationId: string; actor: "runtime";
  kind: "action_dispatch" | "action_result"; actionId: string; inputDigest: string; result?: { status: Action["status"]; output: Record<string, Value> } };
export type ToolPolicy = {
  key: string;
  version: number;
  effect: "read" | "write";
  approval: "none" | "required";
  allowed: boolean;
  inputs: { key: string; type: Field["type"]; required: boolean; options?: string[]; min?: number; max?: number; step?: number }[];
};
export type RuntimeNotice = { kind: "question" | "approval" | "offer" | "message" | "completed" | "handoff" | "blocked" | "clarify"; instanceId?: string; targetId?: string; field?: Field; text?: string; reason?: string;
  /** With a question: the other details asked together with field, in one message. */
  alsoAsk?: Field[];
  /** With reason candidate_product: the catalogue product the reading took from a reference, held for the customer's confirmation. */
  productId?: string };
export type Transition = { state: Snapshot; notices: RuntimeNotice[]; actions: Action[] };
export class TransitionError extends Error {
  constructor(readonly code: string) { super(code); }
}
/** What the business website needs to give the delivery fee of an order (contract 2.1): its own method and payment ids. */
export type FulfillmentQuoteRequest = {
  methodId: string; kind: string; label: string; paymentId: string | null; fields: Record<string, string>;
  currency: string | null; lines: { productId: string; quantity: number; unitAmount: number }[];
};
/**
 * The order needs the website's fee and this turn has none for it: the turn asks the website (`key` names the
 * request) and runs the transition again. The engine stays synchronous and never invents the fee.
 */
export class FulfillmentQuoteRequired extends TransitionError {
  constructor(readonly key: string, readonly request: FulfillmentQuoteRequest) { super("fulfillment_quote_required"); }
}
export function initialSnapshot(businessId: string, conversationId: string, mode: Snapshot["mode"]): Snapshot {
  return { schemaVersion: 4, mode, businessId, conversationId, revision: 0, instances: {}, offers: {}, focusId: null };
}
