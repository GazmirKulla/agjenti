import type { ReferenceProduct } from "@/lib/products/entity-bridge";
import type { TraceObserver } from "./trace";
import type { ConversationStatePayload, WorkflowProgressItem, WorkflowStepDef } from "@/lib/workflows/engine";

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
  knowledgeGap?: { question: string; requestId: string | null; evidence: string; acknowledged: boolean; handoff: boolean };
  /** No message to the customer this turn: the missing answer was all there was to say and the owner chose to wait.
   * reply is then empty and must not be delivered. */
  suspended?: true;
  /** A resume after the owner answered: answered, the reply carries the answer; otherwise the customer no longer
   * needed it and nothing is sent. The server closes the wait with the checkpoint. */
  knowledgeResume?: { linkId: string; answered: boolean };
  /** The customer showed buying interest (quoted in the message): the conversation becomes, or stays, a lead. */
  interest?: { kind: "price" | "availability" | "contact" | "purchase"; summary: string };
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
  workflowId: string | null;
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

export type AgentTurnParams = {
  /** Server-only: a turn with no new customer message, after the owner answered a question this chat waited on.
   * Read by the queue's resume job from the database; never accepted from a client or model. */
  knowledgeResume?: { linkId: string; question: string; answer: string; scope: "business" | "customer"; customerMessage: string | null };
  customerIdentity?: import("@/lib/orders/own-orders").OrderCustomerIdentity;
  /** Injected only by the authenticated queue worker. */
  processTransport?: import("@/lib/calendar/service").BookingEffectGuard;
  configurationPreview?: import("@/lib/agents/communication-configuration").AgentConfigurationPreview;
  /** Isolated test only: what a conversation-training session would change, held in memory. */
  trainingPreview?: import("@/lib/conversation-training/preview").TrainingPreview;
  /** Coordinator-resolved hint, revalidated against the active tenant catalog by adapters. Never a customer API input. */
  selectedProductId?: string;
  selectedServiceId?: string;
  /** Server-read latest outbound message; never supplied by a customer. */
  deliveredReply?: string | null;
  /** Set only by the validated visual executor, never from a client request. */
  trainingVisualScope?: { flowId: string; nodeId: string };
  /** Server-owned, customer-scoped lookup; previews receive an isolated implementation. */
  orderStatusTurn?: (state: ConversationStatePayload) => Promise<AgentTurnResult>;
  orderStatusRequest?: boolean;
  /** Only supplied by the server coordinator; graph previews use the same isolated adapter. */
  bookingTurn?: (state: ConversationStatePayload) => Promise<AgentTurnResult | null>;
  bookingRequest?: boolean;
  bookingNavigation?: boolean;
  informationRequest?: boolean;
  supportRequest?: boolean;
  /** Server-verified excerpts from the isolated test chat; never persisted to CRM. */
  attachmentContext?: string;
  /** Server-resolved products the customer referred to by sharing this business's own post. */
  referencedProductIds?: string[];
  /** Extra text for catalog relevance only (e.g. a shared post's caption); never read as the customer's message. */
  groundingHint?: string;
  hasAttachments?: boolean;
  linearPreview?: boolean;
  linearPreviewDefinition?: { versionId: string; workflowId: string; name: string; steps: WorkflowStepDef[]; productId: string };
  /** A routed order request is not an answer to the pending product field. */
  orderRequest?: boolean;
  visualPreview?: import("@/lib/workflows/visual/types").VisualVersion;
  /** Immutable version selected by the server entity router; never accepted from client payloads. */
  entityVersion?: import("@/lib/workflows/visual/types").VisualVersion | null;
  onTrace?: TraceObserver;
  /** Chat Lab only: the prospect read done before the isolated turn (test mode). */
  prospectPreview?: unknown;
  /** The customer's own Instagram account: the DM sender, or Real chat Inputs. */
  prospectSender?: string | null;
  actionFlowRequest?: boolean;
  /** Server-resolved navigation options, never effect permission. */
  processOffers?: { flowId: string; label: string; versionId: string }[];
  requestedActionFlow?: string;
  actionGuard?: import("@/lib/calendar/service").BookingEffectGuard;
  mode?: "production" | "test";
  source?: "instagram" | "whatsapp" | "admin_chat_lab" | "panel";
  businessId: string;
  message: string;
  hasPhoto: boolean;
  /** The stored customer photos of this turn (`messageId:index`), for a photo the order asks for. */
  photoIds?: string[];
  state?: ConversationStatePayload | null;
  previousResponseId?: string | null;
};
/** Public call signatures delegate to the single coordinator; no alternate engine. */
export async function processAgentTurn(params: AgentTurnParams): Promise<AgentTurnResult> {
  const { processConversationMessage } = await import("./process-conversation-message");
  return processConversationMessage(params);
}
