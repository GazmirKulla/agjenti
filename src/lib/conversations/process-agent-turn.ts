import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import type { TraceObserver } from "./trace";
import type { ConversationStatePayload, WorkflowProgressItem } from "@/lib/workflows/engine";

export type AgentTurnResult = {
  /** Server-owned delivery envelope. Never supplied by a customer or model. */
  processCheckpoint?: { event: import("@/lib/orchestration/contracts").CustomerEvent; expectedRevision: number; targetIds: string[] };
  /** Capability entries and exits of this turn; recorded only once the turn is committed. */
  capabilityEvents?: Omit<import("@/lib/tracking/events").CapabilityEvent, "businessId" | "mode">[];
  /** The customer needs a person (unhappy, complaint, not helped) and what the business chose: hand off or notify. */
  /** evidence: the customer's own words that showed it, verified to be in their message (never stored as text). */
  escalation?: { reason: string; action: "handoff" | "notify"; evidence?: string };
  /** A question the business's sources do not answer, read by the reply and verified by the server (the quote is in the
   * customer's message, the request is one the server offered or a new one). acknowledged: the reply tells the customer
   * the business will find out; handoff: the conversation goes to staff. Recorded for the owner once the turn commits. */
  knowledgeGap?: { question: string; requestId: string | null; evidence: string; acknowledged: boolean; handoff: boolean;
    /** Further unanswered questions of the same message, recorded with it (record_knowledge_gap p_gap.more). */
    more?: { question: string; requestId: string | null }[] };
  /** No message to the customer this turn: the missing answer was all there was to say and the owner chose to wait.
   * reply is then empty and must not be delivered. */
  suspended?: true;
  /** The turn completed successfully without an outbound message. */
  noReply?: true;
  /** A resume after the owner answered: answered, the reply carries the answer; otherwise the customer no longer
   * needed it and nothing is sent. The server closes the wait with the checkpoint. */
  knowledgeResume?: { linkId: string; answered: boolean };
  /** The customer showed buying interest (quoted in the message); recorded with the product they asked about. */
  interest?: { kind: "price" | "availability" | "contact" | "purchase"; summary: string };
  presentedTargetIds?: string[];
  preparedRequest?: import("./prepared-request").PreparedRequest;
  /** Authorized test entry points only; observation, never permission or behavioral proof. */
  configuration?: import("@/lib/agents/configuration-contract").TestConfigurationProvenance;
  /** Server-rendered catalog references in reply; finalized by the coordinator. */
  presentedProducts?: ReferenceProduct[];
  presentedServices?: ReferenceProduct[];
  /** Server-selected photos of presentedProducts, sent after the reply; revalidated by the queue before sending. */
  productPhotos?: import("./reply-photos").ReplyProductPhoto[];
  visualWorkflow?: import("@/lib/workflows/visual/types").VisualTrace;
  /** Isolated/Chat Lab only. Live turns omit this; never treat SIMULATED as a real write. */
  externalActions?: import("@/lib/runtime/execution-context").ExternalAction[];
  handoff?: boolean;
  advisoryHandoff?: boolean;
  reply: string;
  nextState: ConversationStatePayload;
  previousResponseId: string | null;
  productName: string | null;
  workflowProgress: WorkflowProgressItem[];
  debug: {
    model: string;
    source: "ai" | "fallback";
    fallbackReason: string | null;
    agentConfigured: boolean;
    knowledgeCount: number;
    /** Titles of the knowledge given to the agent for this reply (the most relevant ones). */
    knowledgeTitles?: string[];
    productCount: number;
    workflowSteps: string[];
    elapsedMs: number;
    retrievedCatalogIds?: string[];
    retrievedService?: boolean;
    trainingMemoryIds?: string[];
  };
};

/** What every turn carries: the business, the customer's message and the conversation state it continues. */
type TurnCommon = {
  businessId: string;
  message: string;
  hasPhoto: boolean;
  /** The stored customer photos of this turn (`messageId:index`), for a photo the order asks for. */
  photoIds?: string[];
  /** The photos the customer sent in the last day of this conversation, this turn's included (customer-photos.ts). */
  customerPhotos?: import("@/lib/orchestration/contracts").CustomerPhoto[];
  state?: ConversationStatePayload | null;
  previousResponseId?: string | null;
  onTrace?: TraceObserver;
  /** Server-verified excerpts of what the customer shared (attachments, a shared post); never persisted to CRM. */
  attachmentContext?: string;
  /** Server-resolved products the customer referred to by sharing this business's own post. */
  referencedProductIds?: string[];
  /** From the shared references (message-references.ts): this turn points at something not matched by id. */
  referenceCandidates?: boolean;
  /** Extra text for catalog relevance only (e.g. a shared post's caption); never read as the customer's message. */
  groundingHint?: string;
  /**
   * References whose image the reading may ask to see once (a customer photo or story without text), and the caller's
   * reader: it reads the asked refs and returns the turn's new attachmentContext (null when nothing could be read).
   * Supplied only by the live turn with the business's vision switch on, and by AIB fixtures; never by a client.
   */
  visualReferences?: { candidates: { ref: string; kind: string }[]; read: (refs: string[]) => Promise<string | null> };
};

/** Fields that belong to one kind of turn only; the other kind may not carry them. */
type LiveOnly = {
  /** Injected only by the authenticated queue worker: the lease the turn's effects and checkpoint run under. */
  processTransport?: import("@/lib/calendar/service").BookingEffectGuard;
  /** Server webhook identity, never accepted from chat text or preview state. */
  customerIdentity?: import("@/lib/orders/own-orders").OrderCustomerIdentity;
  /** Server-only: a turn with no new customer message, after the owner answered a question this chat waited on.
   * Read by the queue's resume job from the database; never accepted from a client or model. */
  knowledgeResume?: { linkId: string; question: string; answer: string; scope: "business" | "customer"; customerMessage: string | null };
  /** Server-read latest outbound message; never supplied by a customer. */
  deliveredReply?: string | null;
  /** The customer's own Instagram account: the DM sender, or Real chat Inputs. */
  prospectSender?: string | null;
  /**
   * Server-only, from the message-change job (message-corrections.ts): the customer edited or deleted an earlier
   * message an open process took facts from. An edit is read as the customer's new message with the earlier text
   * alongside; a deletion withdraws the facts of those turns without a reading.
   */
  messageChange?: { kind: "edit" | "delete"; previousText: string | null; withdrawnEventIds: string[] };
};
type IsolatedOnly = {
  /** Internal diagnostics with a synthetic world. Never populated from a client request. */
  replyDiagnostic?: { mediaConversationId?: string; capture: (stage: "raw" | "validated" | "composed", value: unknown) => void };
  configurationPreview?: import("@/lib/agents/communication-configuration").AgentConfigurationPreview;
  /** What a conversation-training session would change, held in memory. */
  trainingPreview?: import("@/lib/conversation-training/preview").TrainingPreview;
  /** An unpublished visual process under test. */
  visualPreview?: import("@/lib/workflows/visual/types").VisualVersion;
  /** Chat Lab only: the prospect read done before the isolated turn. */
  prospectPreview?: unknown;
  /** The real conversation's channel the reply is written for (its layout and bold), as in a live turn: the owner's
   * reply suggestion. Formatting only; the turn still changes nothing real. */
  channel?: "instagram" | "whatsapp";
};
type None<T> = { [K in keyof T]?: never };

/** A turn in a real conversation: a channel, the panel's real chat, or the resume after the owner answered. */
export type LiveTurnParams = TurnCommon & LiveOnly & None<IsolatedOnly> & {
  mode: "production";
  source?: "instagram" | "whatsapp" | "panel";
};
/** A turn that changes nothing real: the owner's tests, Chat Lab and the training and proposal comparisons. */
export type IsolatedTurnParams = TurnCommon & IsolatedOnly & None<LiveOnly> & {
  mode: "test";
  source?: "admin_chat_lab";
};
/** Every turn says which kind it is; the fields of the other kind cannot be set on it. */
export type AgentTurnParams = LiveTurnParams | IsolatedTurnParams;

/** Public call signatures delegate to the single coordinator; no alternate engine. */
export async function processAgentTurn(params: AgentTurnParams): Promise<AgentTurnResult> {
  const { processConversationMessage } = await import("./process-conversation-message");
  return processConversationMessage(params);
}
