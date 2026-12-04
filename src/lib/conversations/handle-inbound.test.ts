import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  process: vi.fn(),
  send: vi.fn(),
  whatsappSend: vi.fn(),
  profile: vi.fn(),
  rpc: vi.fn(),
  aiReaction: vi.fn(),
  marketingReview: vi.fn(),
  decrypt: vi.fn(),
  // Spies over the real implementations (see below): the step tests observe or replace them, the others run them as before.
  prepareReply: vi.fn(), notifyGap: vi.fn(), notifyStaff: vi.fn(), interest: vi.fn(), events: vi.fn(),
  transcribe: vi.fn(), behavior: vi.fn(), sharedMedia: vi.fn(), avatar: vi.fn(),
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceSupabase: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("@/lib/campaigns/preference", () => ({ reviewMarketingPreference: mocks.marketingReview }));
vi.mock("./process-conversation-message", () => ({ processConversationMessage: mocks.process }));
vi.mock("./ai-reaction-runtime",()=>({runAiReaction:mocks.aiReaction}));
vi.mock("@/lib/crypto/tokens", () => ({
  decryptSecret: () => mocks.decrypt(),
}));
type Real = Record<string, (...args: never[]) => unknown>;
const through = (spy: ReturnType<typeof vi.fn>, real: (...args: never[]) => unknown) => spy.mockImplementation((...args: unknown[]) => real(...args as never[]));
vi.mock("./workflow-reply", async real => ({ ...await real<Real>(), prepareWorkflowReply: mocks.prepareReply }));
// Recorded events are observed, never stored (as in the shared test setup).
vi.mock("@/lib/tracking/events", async real => ({ ...await real<Real>(), recordCapabilityEvents: mocks.events }));
vi.mock("./knowledge-requests", async real => ({ ...await real<Real>(), notifyOwnersOfKnowledgeGap: mocks.notifyGap }));
vi.mock("./escalation", async real => ({ ...await real<Real>(), notifyStaffOfUnhappyCustomer: mocks.notifyStaff }));
vi.mock("./interest-reading", async real => ({ ...await real<Real>(), readCustomerInterest: mocks.interest }));
vi.mock("./voice-media", async real => ({ ...await real<Real>(), transcribeMessageMedia: mocks.transcribe }));
vi.mock("@/lib/agents/behavior", async real => ({ ...await real<Real>(), loadAgentBehavior: mocks.behavior }));
vi.mock("./shared-media-context", async real => ({ ...await real<Real>(), sharedMediaTurnContext: mocks.sharedMedia }));
vi.mock("./participant-avatar", async real => ({ ...await real<Real>(), refreshInstagramParticipantAvatar: mocks.avatar }));
vi.mock("@/lib/whatsapp/api", () => ({ sendWhatsAppText: mocks.whatsappSend }));
vi.mock("@/lib/instagram/send", () => ({ sendInstagramText: mocks.send }));
vi.mock("@/lib/instagram/user-profile", () => ({
  fetchInstagramUserProfile: mocks.profile,
}));

import { handleInboundMessage } from "./handle-inbound";
import { runWorkflowQueue } from "./workflow-queue";
import type { WorkflowJob } from "./workflow-reply";
import { initialSnapshot, type Snapshot } from "@/lib/orchestration/contracts";
import { emptyState } from "@/lib/workflows/engine";
import type { NormalizedIncomingMessage } from "@/lib/instagram/types";
const message: NormalizedIncomingMessage = {
  channel: "instagram",
  externalMessageId: "msg-a",
  externalParticipantId: "customer-ig",
  phone: null,
  senderUsername: null,
  senderDisplayName: null,
  text: "Bluzë",
  attachments: [],
  timestamp: new Date("2026-10-03T10:00:00Z"),
  contextMetadata: { instagramAccountId: "ig-a" },
  rawPayload: {},
};
let deliveryAttempt: {status:string;reply:string} | null;
let outboundResult: { data: {body:string;source:string;delivery_status:string} | null; error: {message:string} | null };
let historyResult: {data: unknown[]; error: {message:string} | null} | undefined;
let paused = false;
let auto = true;
let conversationAuto: boolean | null = null;
let businessPolicyError: { code: string; message: string } | null = null;
let newConversation = false;
let webhookInsertCode: string | null = null;
const nativeCollected = (extra: Partial<Snapshot> = {}): Snapshot => ({ ...initialSnapshot("business-a", "conversation-a", "live"), ...extra });
let savedState: Snapshot | Record<string, unknown> = nativeCollected();
let writes: { table: string; operation: string; data: unknown }[] = [];
let inboundResult: { data: { id: string } | null; error: { code: string; message: string } | null };
let inboundException: Error | null;
let failInboundId: string | null;
let duplicateResult: { data: { id: string } | null; error: { code: string; message: string } | null };
let webhookEvents: Set<string>;
let duplicateFilters: Record<string, unknown>;
let originalReceipt: { data: { conversation_id: string } | null; error: { message: string } | null };
let originalStatus: string;
let conversationLookups: Record<string, unknown>[];
let connectionMissing: boolean;
let conversationInsertFails: boolean;
beforeEach(async () => {
  vi.clearAllMocks();
  connectionMissing = false;
  conversationInsertFails = false;
  mocks.decrypt.mockReturnValue("fake-meta-token");
  mocks.events.mockResolvedValue(undefined);
  const actual = {
    reply: await vi.importActual<Real>("./workflow-reply"), gap: await vi.importActual<Real>("./knowledge-requests"),
    staff: await vi.importActual<Real>("./escalation"),
    interest: await vi.importActual<Real>("./interest-reading"), voice: await vi.importActual<Real>("./voice-media"),
    behavior: await vi.importActual<Real>("@/lib/agents/behavior"), media: await vi.importActual<Real>("./shared-media-context"),
    avatar: await vi.importActual<Real>("./participant-avatar"),
  };
  through(mocks.prepareReply, actual.reply.prepareWorkflowReply); through(mocks.notifyGap, actual.gap.notifyOwnersOfKnowledgeGap);
  through(mocks.notifyStaff, actual.staff.notifyStaffOfUnhappyCustomer);
  through(mocks.interest, actual.interest.readCustomerInterest); through(mocks.transcribe, actual.voice.transcribeMessageMedia);
  through(mocks.behavior, actual.behavior.loadAgentBehavior); through(mocks.sharedMedia, actual.media.sharedMediaTurnContext);
  through(mocks.avatar, actual.avatar.refreshInstagramParticipantAvatar);
  mocks.marketingReview.mockResolvedValue(undefined);
  vi.unstubAllEnvs();
  paused = false;
  historyResult = undefined;
  outboundResult = {data:null,error:null};
  deliveryAttempt = null;
  auto = true;
  conversationAuto = null;
  businessPolicyError = null;
  newConversation = false;
  webhookInsertCode = null;
  savedState = nativeCollected();
  writes = [];
  inboundResult = { data: { id: "inbound-a" }, error: null };
  inboundException = null;
  failInboundId = null;
  duplicateResult = { data: { id: "inbound-a" }, error: null };
  webhookEvents = new Set();
  duplicateFilters = {};
  originalReceipt = { data: null, error: null };
  originalStatus = "active";
  conversationLookups = [];
  mocks.rpc.mockImplementation(async (name, input) => name === "commit_process_checkpoint" ? checkpointReceipt(input) : { data: true, error: null });
  mocks.aiReaction.mockResolvedValue({decision:{kind:'none',reason:'synthetic_disabled'}});
  mocks.process.mockImplementation(async (input) => nativeTurn(input));
  mocks.send.mockResolvedValue({ ok: true, messageId: "meta-reply" });
  mocks.whatsappSend.mockResolvedValue({ ok: true, messageId: "wa-reply" });
  mocks.profile.mockResolvedValue({ username: "customer_ig", name: "Klient Test" });
  mocks.from.mockImplementation((table: string) => {
    let op = "select";
    let columns = "";
    let inserted: Record<string, unknown> = {};
    const filters: Record<string, unknown> = {};
    const result = () => {
      if (table === "businesses" && op === "select" && businessPolicyError) return { data: null, error: businessPolicyError };
      if ((table === "instagram_connections" || table === "whatsapp_connections") && op === "select" && connectionMissing) return { data: null, error: null };
      if (table === "conversations" && op === "insert" && conversationInsertFails) return { data: null, error: { code: "57014", message: "timeout" } };
      if (table === "conversations" && op === "select") conversationLookups.push({ ...filters });
      if (table === "conversations" && op === "select" && newConversation) return { data: null, error: null };
      if (table === "messages" && op === "insert" && inserted.direction === "inbound") {
        if (inserted.external_message_id === failInboundId) return { data: null, error: { code: "57014", message: "timeout" } };
        if (inboundException) throw inboundException;
        return inboundResult;
      }
      if (table === "workflow_inbound_queue" && op === "select") return {data:deliveryAttempt,error:null};
      if (table === "messages" && op === "select" && columns.startsWith("body,direction")) {
        const history = Array.isArray((savedState as Snapshot).history) ? (savedState as Snapshot).history ?? [] : [];
        return historyResult ?? {data: [...history].reverse().map((row, i) => ({ body: row.content, direction: row.role === "user" ? "inbound" : "outbound", source: row.role === "user" ? "customer" : "agent", delivery_status: "sent", external_message_id: `history-${i}` })), error:null};
      }
      if (table === "messages" && op === "select" && filters.direction === "outbound") return outboundResult;
      if (table === "messages" && op === "select" && columns === "conversation_id") return originalReceipt;
      if (table === "messages" && op === "select") {
        duplicateFilters = filters;
        return duplicateResult;
      }
      if (table === "webhook_events") {
        if (op === "select") return { data: webhookEvents.has(String(filters.external_event_id)) ? { id: "event-a" } : null, error: null };
        if (op === "insert") {
          const code = webhookInsertCode ?? (webhookEvents.has(String(inserted.external_event_id)) ? "23505" : null);
          if (code) return { data: null, error: { code, message: "Insert failed" } };
          webhookEvents.add(String(inserted.external_event_id));
        }
      }
      return ({
      error: table === "webhook_events" && op === "insert" && webhookInsertCode ? { code: webhookInsertCode, message: "Insert failed" } : null,
      data:
        table === "webhook_events"
          ? op === "select"
            ? null
            : { id: "event-a" }
          : (table === "instagram_connections" || table === "whatsapp_connections")
            ? {
                id: "connection-a",
                business_id: "business-a",
                ig_user_id: "ig-a",
                phone_number_id: "123456",
                access_token_ciphertext: "sealed",
                status: "connected",
              }
            : table === "conversations"
                ? {
                    id: typeof filters.id === "string" ? filters.id : "conversation-a",
                    status: paused ? "paused" : originalStatus,
                    auto_reply: conversationAuto,
                    openai_previous_response_id: "resp_old",
                  }
                : table === "businesses"
                  ? { auto_reply: auto }
                  : table === "conversation_states"
                    ? { collected: savedState, revision: "revision" in savedState && typeof savedState.revision === "number" ? savedState.revision : 0 }
                    : { id: "row-a" },
    });
    };
    const chain = {
      select: vi.fn((value: string) => {columns=value; return chain;}),
      eq: vi.fn((key: string, value: unknown) => { filters[key] = value; return chain; }),
      neq: vi.fn(() => chain),
      or: vi.fn(() => chain),
      lt: vi.fn(() => chain),
      not: vi.fn(() => chain),
      in: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      maybeSingle: async () => result(),
      single: async () => result(),
      throwOnError: async () => result(),
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(result()).then(resolve),
      insert: (data: unknown) => {
        op = "insert";
        inserted = data as Record<string, unknown>;
        writes.push({ table, operation: op, data });
        return chain;
      },
      update: (data: unknown) => {
        op = "update";
        writes.push({ table, operation: op, data });
        return chain;
      },
      upsert: (data: unknown) => {
        op = "upsert";
        writes.push({ table, operation: op, data });
        return chain;
      },
    };
    return chain;
  });
});

// Native coordinator contract double; transport still runs real checkpoint validation.
function nativeTurn(input: { businessId: string; message: string; processTransport?: { revision: number; conversationId: string } }, handoff = false, advisory = false) {
 const revision = input.processTransport?.revision ?? 0;
 const runtime = { ...initialSnapshot(input.businessId, input.processTransport?.conversationId ?? "", "live"), revision: revision + 1, ...(handoff && !advisory ? { handoffRequested: true } : {}) };
 return { reply: "Përgjigje nga pipeline", nextState: { ...emptyState(), runtime }, previousResponseId: "resp_new", workflowId: "workflow-a",
  handoff, advisoryHandoff: advisory, processCheckpoint: { event: { id: "test-reply", businessId: input.businessId, conversationId: input.processTransport?.conversationId ?? "", actor: "customer", message: input.message }, expectedRevision: revision, targetIds: [] } };
}
function checkpointReceipt(input: { p_state: { revision: number } }) { return { data: { replayed: false, state: input.p_state, revision: input.p_state.revision }, error: null }; }

const queuedJob = () => ({ id: 17, business_id: "business-a", connection_id: "connection-a", participant_id: message.externalParticipantId, payload: message, status: "processing", lease_token: "lease-a", reply: null });

it.each([false, true])("retry uses original conversation, never a newer same-participant thread; receipt=%s", async fromReceipt => {
  originalStatus = "completed";
  if (fromReceipt) originalReceipt = { data: { conversation_id: "original-conversation" }, error: null };
  const job: WorkflowJob = { ...queuedJob(), ...(fromReceipt ? {} : { conversation_id: "original-conversation" }) };
  await handleInboundMessage(message, job);
  expect(conversationLookups[0]).toMatchObject({ id: "original-conversation", business_id: "business-a" });
  expect(mocks.rpc).toHaveBeenCalledWith("bind_workflow_inbound", expect.objectContaining({ p_conversation: "original-conversation" }));
  expect(writes.some(w => w.table === "conversations" && w.operation === "insert")).toBe(false);
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it.each([false, null])("does not persist inbound or execute before binding is confirmed (%s)", async data => {
  mocks.rpc.mockResolvedValue({ data, error: null });
  await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("binding not confirmed");
  expect(writes.some(w => w.table === "messages" && w.operation === "insert")).toBe(false);
  expect(mocks.process).not.toHaveBeenCalled();
});

it("does not fall back to another conversation after the original identity read fails", async () => {
  originalReceipt = { data: null, error: { message: "unavailable" } };
  await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("identity unavailable");
  expect(conversationLookups).toHaveLength(0);
  expect(mocks.process).not.toHaveBeenCalled();
});

it("does not recreate a missing pinned conversation", async () => {
  newConversation = true;
  await expect(handleInboundMessage(message, { ...queuedJob(), conversation_id: "gone" })).rejects.toThrow("original conversation unavailable");
  expect(writes.some(w => w.table === "conversations" && w.operation === "insert")).toBe(false);
});
describe.each(["instagram", "whatsapp"] as const)("%s policy reads through the real inbound/queue boundary", channel => {
  const job = (): WorkflowJob => ({ ...queuedJob(), payload: {
    ...message, channel, timestamp: new Date(),
    contextMetadata: channel === "instagram" ? { instagramAccountId: "ig-a" } : { whatsappPhoneNumberId: "123456" },
  } });
  const claim = (...jobs: WorkflowJob[]) => {
    // PostgreSQL owns lease eligibility/retry limits; do not emulate that engine here.
    mocks.rpc.mockImplementation(async (name: string, input) => {
      if (name === "claim_workflow_transport") return { data: jobs.length ? [jobs.shift()] : [], error: null };
      if (name === "workflow_inbound_batch_wait_ms") return { data: 0, error: null };
      if (name === "begin_workflow_send" || name === "bind_workflow_inbound") return { data: true, error: null };
      if (name === "commit_process_checkpoint") return checkpointReceipt(input);
      if (name === "finish_workflow_send") return { data: null, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
  };
  const expectNoExecution = () => {
    expect(mocks.process).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.whatsappSend).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).not.toContain("commit_process_checkpoint");
    expect(writes.some(write => write.table === "conversation_states")).toBe(false);
  };

  it("retries an inherited policy read failure without advancing state or releasing the job as ignored", async () => {
    businessPolicyError = { code: "08006", message: "database policy read failed" };
    const input = job();
    const before = Date.now();
    const stateBefore = structuredClone(savedState);
    claim(input);
    expect(await runWorkflowQueue(1)).toBe(0);
    expectNoExecution();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(writes.filter(write => write.table !== "workflow_inbound_queue")).toEqual([]);
    expect(savedState).toEqual(stateBefore);
    expect(input.status).toBe("processing");
    const updates = writes.filter(write => write.table === "workflow_inbound_queue");
    expect(updates).toHaveLength(1);
    expect(updates[0].data).toEqual({ leased_until: expect.any(String), error: "Workflow processing failed" });
    const retryAt = Date.parse((updates[0].data as { leased_until: string }).leased_until);
    expect(retryAt).toBeGreaterThanOrEqual(before + 30000);
    expect(retryAt).toBeLessThanOrEqual(Date.now() + 30000);
    const queue = mocks.from.mock.results[mocks.from.mock.calls.findLastIndex(([table]) => table === "workflow_inbound_queue")].value;
    expect(queue.eq.mock.calls).toEqual([["id", input.id], ["lease_token", input.lease_token], ["status", "processing"]]);
    // No fresh claim means no local replay, including while the lease is still held.
    expect(await runWorkflowQueue(1)).toBe(0);
    expectNoExecution();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(writes.filter(write => write.table === "workflow_inbound_queue")).toHaveLength(1);
  });

  it.each([
    { override: null, business: false, allowed: false },
    { override: false, business: true, allowed: false },
    { override: null, business: true, allowed: true },
    { override: true, business: false, allowed: true },
  ])("preserves verified policy precedence: conversation=$override business=$business", async ({ override, business, allowed }) => {
    conversationAuto = override;
    auto = business;
    claim(job());
    expect(await runWorkflowQueue(1)).toBe(1);
    if (!allowed) {
      expectNoExecution();
      expect(writes).toContainEqual({ table: "workflow_inbound_queue", operation: "update", data: { status: "ignored", leased_until: null } });
    } else {
      expect(mocks.process).toHaveBeenCalledOnce();
      expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ businessId: "business-a", source: channel }));
      expect(channel === "instagram" ? mocks.send : mocks.whatsappSend).toHaveBeenCalledOnce();
      expect(mocks.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: true }));
    }
  });

  it("recovers the same inbound with a new lease and produces only one state commit and provider send", async () => {
    businessPolicyError = { code: "08006", message: "temporary failure" };
    const input = job();
    claim(input);
    expect(await runWorkflowQueue(1)).toBe(0);
    expectNoExecution();
    businessPolicyError = null;
    // An inbound saved by an earlier delivery must still be deduplicated on recovery.
    inboundResult = { data: null, error: { code: "23505", message: "already saved" } };
    const retry = { ...input, lease_token: "lease-retry" };
    claim(retry);
    expect(await runWorkflowQueue(1)).toBe(1);
    expect(await runWorkflowQueue(1)).toBe(0);
    expect(duplicateFilters).toMatchObject({ business_id: "business-a", conversation_id: "conversation-a", external_message_id: message.externalMessageId,
      [channel === "instagram" ? "instagram_connection_id" : "whatsapp_connection_id"]: "connection-a" });
    expect(mocks.process).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "commit_process_checkpoint")).toHaveLength(1);
    expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_job: input.id, p_token: "lease-retry" }));
    expect(mocks.send.mock.calls.length + mocks.whatsappSend.mock.calls.length).toBe(1);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "finish_workflow_send")).toHaveLength(1);
  });

  it("keeps staff ownership when a previously failing policy read recovers", async () => {
    businessPolicyError = { code: "08006", message: "temporary failure" };
    const input = job();
    claim(input);
    expect(await runWorkflowQueue(1)).toBe(0);
    businessPolicyError = null;
    paused = true;
    claim({ ...input, lease_token: "lease-retry" });
    expect(await runWorkflowQueue(1)).toBe(1);
    expectNoExecution();
    expect(writes).toContainEqual({ table: "workflow_inbound_queue", operation: "update", data: { status: "ignored", leased_until: null } });
  });

  it("does not persist policy OFF on a new conversation when the initial policy read fails", async () => {
    newConversation = true;
    businessPolicyError = { code: "08006", message: "temporary failure" };
    claim(job());
    expect(await runWorkflowQueue(1)).toBe(0);
    expectNoExecution();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(writes.some(write => write.table === "conversations" && write.operation === "insert")).toBe(false);
  });
});
it("persists the four original messages and generates one combined turn", async () => {
 const texts = ["Ckemi", "Si jeni", "Dua te porosis montesori", "E keni ne gjendje?"];
 const originals = texts.map((text, i) => ({ ...message, externalMessageId: i ? `msg-${i}` : message.externalMessageId, text }));
 const job = { ...queuedJob(), batch_payloads: originals };
 await handleInboundMessage(message, job);
 expect(writes.filter(w => w.table === "messages").map(w => w.data)).toEqual(originals.map(original => expect.objectContaining({ external_message_id: original.externalMessageId, body: original.text })));
 expect(mocks.process).toHaveBeenCalledOnce();
 expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ message: texts.join("\n") }));
 expect(mocks.rpc.mock.calls.filter(([name]) => name === "commit_process_checkpoint")).toHaveLength(1);
 expect(job.status).toBe("prepared");
 expect(mocks.send).not.toHaveBeenCalled();
});
it("does not process a partly saved batch and resumes it without changing membership", async () => {
 const originals = [message, { ...message, externalMessageId: "second", text: "Montessori" }];
 const job = { ...queuedJob(), batch_payloads: originals };
 failInboundId = "second";
 await expect(handleInboundMessage(message, job)).rejects.toThrow("message_insert");
 expect(mocks.process).not.toHaveBeenCalled();
 expect(mocks.rpc).not.toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
 failInboundId = null;
 inboundResult = { data: null, error: { code: "23505", message: "already saved" } };
 await handleInboundMessage(message, job);
 expect(mocks.process).toHaveBeenCalledOnce();
 expect(job.batch_payloads).toEqual(originals);
});
it.each(["Private customer message ".repeat(5), null])("logs only IDs and text length at inbound start (%#)", async text => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const incoming = { ...message, text };
  try {
    await handleInboundMessage(incoming, { ...queuedJob(), payload: incoming });
    expect(log).toHaveBeenCalledWith("[inbound] start", {
      externalMessageId: incoming.externalMessageId,
      externalParticipantId: incoming.externalParticipantId,
      textLength: text?.length ?? 0,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Private customer message");
  } finally {
    log.mockRestore();
  }
});

describe("inbound persistence boundary", () => {
  it.each([false, true])("stops before processing on database error, queued=%s", async queued => {
    inboundResult = { data: null, error: { code: "XX000", message: "Private database details" } };
    await expect(handleInboundMessage(message, queued ? queuedJob() : undefined)).rejects.toThrow();
    expect(mocks.process).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
    expect(mocks.send).not.toHaveBeenCalled();
    expect(writes.filter(w => w.table === "conversation_states")).toEqual([]);
    expect(webhookEvents.size).toBe(0);
  });
  it.each([false, true])("retries after a failed save without poisoning the event receipt, queued=%s", async queued => {
    inboundResult = { data: null, error: { code: "57014", message: "timeout" } };
    await expect(handleInboundMessage(message, queued ? queuedJob() : undefined)).rejects.toThrow();
    inboundResult = { data: { id: "inbound-a" }, error: null };
    await handleInboundMessage(message, queuedJob());
    expect(mocks.process).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each([false, true])("rejects an unconfirmed insert with no ID, queued=%s", async queued => {
    inboundResult = { data: null, error: null };
    await expect(handleInboundMessage(message, queued ? queuedJob() : undefined)).rejects.toThrow();
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it.each([false, true])("recovers a stored inbound after a transport timeout, queued=%s", async queued => {
    inboundException = new TypeError("fetch failed: private details");
    await expect(handleInboundMessage(message, queued ? queuedJob() : undefined)).rejects.toThrow();
    expect(mocks.process).not.toHaveBeenCalled();
    inboundException = null;
    inboundResult = { data: null, error: { code: "23505", message: "duplicate" } };
    await handleInboundMessage(message, queuedJob());
    expect(mocks.process).toHaveBeenCalledOnce();
    expect(duplicateFilters).toEqual({ business_id: "business-a", conversation_id: "conversation-a", instagram_connection_id: "connection-a", external_message_id: "msg-a", direction: "inbound", source: "customer" });
  });
  it.each([null, { code: "57014", message: "lookup timeout" }])("rejects an unverified unique violation (%j)", async error => {
    inboundResult = { data: null, error: { code: "23505", message: "duplicate" } };
    duplicateResult = { data: null, error };
    await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow();
    expect(mocks.process).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
  });
  it("records a safe correlation identifier and database code without database details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      inboundResult = { data: null, error: { code: "57014", message: "private token and customer data" } };
      await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("workflow-job:17");
      expect(log).toHaveBeenCalledWith("[inbound] persistence failed", expect.objectContaining({ correlationId: "workflow-job:17", stage: "message_insert", databaseCode: "57014", conversationId: "conversation-a" }));
      expect(JSON.stringify(log.mock.calls)).not.toContain("private token");
    } finally { log.mockRestore(); }
  });
  it("resumes a saved inbound when its legacy event receipt failed", async () => {
    webhookInsertCode = "XX000";
    await expect(handleInboundMessage(message)).rejects.toThrow("event_receipt");
    expect(mocks.process).not.toHaveBeenCalled();
    expect(webhookEvents.size).toBe(0);
    webhookInsertCode = null;
    inboundResult = { data: null, error: { code: "23505", message: "already stored" } };
    await handleInboundMessage(message, queuedJob());
    expect(mocks.process).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
  });
  it("verifies WhatsApp duplicates against the WhatsApp connection", async () => {
    inboundResult = { data: null, error: { code: "23505", message: "duplicate" } };
    const incoming = { ...message, channel: "whatsapp" as const, contextMetadata: { whatsappPhoneNumberId: "123456" } };
    await handleInboundMessage(incoming, { ...queuedJob(), payload: incoming });
    expect(duplicateFilters).toMatchObject({ whatsapp_connection_id: "connection-a" });
    expect(duplicateFilters).not.toHaveProperty("instagram_connection_id");
  });
});
describe("real inbound integration with shared processor", () => {
  it("prepares the shared next state and exact reply for queue delivery", async () => {
    const job = queuedJob();
    await handleInboundMessage(message, job);
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({
      businessId: "business-a", message: "Bluzë", hasPhoto: false,
      state: expect.objectContaining({ runtime: expect.objectContaining({ schemaVersion: 4 }), recentMessages: [] }), previousResponseId: "resp_old",
    }));
    expect(writes.some(w => w.table === "customers")).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({
      p_state: expect.objectContaining({ schemaVersion: 4 }),
      p_reply: "Përgjigje nga pipeline",
    }));
    expect(job.status).toBe("prepared");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("does not create a CRM customer on first inbound message", async () => {
    // Force new conversation path: open lookup returns null.
    mocks.from.mockImplementation((table: string) => {
      let op = "select";
      let selectCount = 0;
      const result = () => {
        if (table === "webhook_events") {
          return {
            error: null,
            data: op === "select" ? null : { id: "event-a" },
          };
        }
        if ((table === "instagram_connections" || table === "whatsapp_connections")) {
          return {
            error: null,
            data: {
              id: "connection-a",
              business_id: "business-a",
              ig_user_id: "ig-a",
                phone_number_id: "123456",
              access_token_ciphertext: "sealed",
              status: "connected",
            },
          };
        }
        if (table === "conversations") {
          selectCount += 1;
          // first open lookup + completed lookup => null; insert returns id
          if (op === "insert") {
            return { error: null, data: { id: "conversation-new" } };
          }
          return { error: null, data: null };
        }
        if (table === "businesses") {
          return { error: null, data: { auto_reply: false } };
        }
        return { error: null, data: { id: "row-a" } };
      };
      const chain = {
        select: vi.fn(() => {
          op = "select";
          return chain;
        }),
        eq: vi.fn(() => chain),
        neq: vi.fn(() => chain),
      lt: vi.fn(() => chain),
      not: vi.fn(() => chain),
        in: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        maybeSingle: async () => result(),
        single: async () => result(),
        insert: (data: unknown) => {
          op = "insert";
          writes.push({ table, operation: "insert", data });
          return chain;
        },
        update: (data: unknown) => {
          op = "update";
          writes.push({ table, operation: "update", data });
          return chain;
        },
        upsert: (data: unknown) => {
          op = "upsert";
          writes.push({ table, operation: "upsert", data });
          return chain;
        },
      };
      void selectCount;
      return chain;
    });
    await handleInboundMessage({
      ...message,
      externalMessageId: "msg-new-thread",
    });
    expect(writes.some((w) => w.table === "customers")).toBe(false);
    expect(writes).toContainEqual({
      table: "conversations",
      operation: "insert",
      data: expect.objectContaining({
        customer_id: null,
        instagram_participant_id: "customer-ig",
        participant_username: "customer_ig",
      }),
    });
  });
  it("preserves the paused/auto-off production gate", async () => {
    paused = true;
    await handleInboundMessage(message);
    paused = false;
  outboundResult = {data:null,error:null};
  deliveryAttempt = null;
    auto = false;
    await handleInboundMessage({ ...message, externalMessageId: "second" });
    expect(mocks.process).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("keeps Meta dashboard synthetic events out of real conversations", async () => {
    await handleInboundMessage({
      ...message,
      contextMetadata: { metaDashboardTest: true },
    });
    expect(mocks.process).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(writes.every((w) => w.table === "webhook_events")).toBe(true);
  });
  it("ignores repeated Meta dashboard tests with the same mid", async () => {
    let seen = false;
    mocks.from.mockImplementation((table: string) => {
      const chain = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        maybeSingle: async () =>
          table === "webhook_events" && seen
            ? { error: null, data: { id: "event-existing" } }
            : { error: null, data: null },
        insert: (data: unknown) => {
          seen = true;
          writes.push({ table, operation: "insert", data });
          return chain;
        },
      };
      return chain;
    });
    const synthetic = {
      ...message,
      externalMessageId: "random_mid",
      contextMetadata: { metaDashboardTest: true },
    };
    await handleInboundMessage(synthetic);
    await handleInboundMessage(synthetic);
    expect(writes).toHaveLength(1);
    expect(mocks.process).not.toHaveBeenCalled();
  });
});

it("pauses a visual handoff before sending and preserves its collected state", async () => {
  mocks.process.mockImplementation(async input => nativeTurn(input, true));
  await handleInboundMessage(message, queuedJob());
  expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_state: expect.objectContaining({ handoffRequested: true }) }));
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.aiReaction).not.toHaveBeenCalled();
});
it("optional AI reaction failure cannot undo or retry the prepared normal reply", async () => {
  const history = [{ role: "user" as const, content: "Ku është dyqani?" }, { role: "assistant" as const, content: "Rruga Test 1." }];
  savedState = nativeCollected({ history });
  mocks.aiReaction.mockImplementation(async () => {
    expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_reply: "Përgjigje nga pipeline" }));
    throw new Error("Synthetic reaction unavailable");
  });
  const job = queuedJob();
  await expect(handleInboundMessage({ ...message, text: "Faleminderit" }, job)).resolves.toBeUndefined();
  expect(mocks.aiReaction).toHaveBeenCalledWith(expect.objectContaining({ messageId: "inbound-a", jobId: job.id, leaseToken: job.lease_token,
    context: { history, preparedReply: "Përgjigje nga pipeline", pendingWork: false } }));
  expect(job.status).toBe("prepared");
  expect(job.reply).toBe("Përgjigje nga pipeline");
  expect(mocks.process).toHaveBeenCalledOnce();
});
it("allows an explicitly resumed handoff to start a new run without erasing collected data", async () => {
  savedState = nativeCollected({ handoffRequested: true, instances: { request: { id: "request", definitionId: "inquiry", versionId: "v1", stepId: "email", status: "handoff", facts: { email: { fieldId: "email", subject: "customer", value: "demo@example.test", revision: 1, eventId: "e", evidence: "demo@example.test" } } } }, focusId: "request" });
  await handleInboundMessage(message, queuedJob());
  expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ previousResponseId: null, state: expect.objectContaining({ runtime: expect.objectContaining({ handoffRequested: false, instances: expect.objectContaining({ request: expect.objectContaining({ facts: expect.objectContaining({ email: expect.objectContaining({ value: "demo@example.test" }) }) }) }) }) }) }));
});
it("does not execute the same webhook twice when concurrent inserts collide", async () => {
  webhookInsertCode = "23505";
  await handleInboundMessage(message);
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});
it("does not execute a message whose event cannot be persisted", async () => {
  webhookInsertCode = "XX000";
  await expect(handleInboundMessage(message)).rejects.toThrow();
  expect(mocks.process).not.toHaveBeenCalled();
});
it("treats a repeated Meta test event as recorded by its unique-violation code, and warns about any other failure", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const synthetic = { ...message, externalMessageId: "random_mid", contextMetadata: { metaDashboardTest: true } };
  webhookInsertCode = "23505";
  await expect(handleInboundMessage(synthetic)).resolves.toEqual({ skipped: "meta_test" });
  expect(warn).not.toHaveBeenCalled();
  webhookInsertCode = "XX000";
  await expect(handleInboundMessage(synthetic)).resolves.toEqual({ skipped: "meta_test" });
  expect(warn).toHaveBeenCalledWith("[inbound] meta_test insert failed", expect.anything());
  warn.mockRestore();
});

it("keeps automatic replies on for advisory workflow handoffs",async()=>{
 mocks.process.mockImplementation(async input => nativeTurn(input, true, true));
 await handleInboundMessage(message, queuedJob());
 expect(writes).not.toContainEqual({table:"conversations",operation:"update",data:{status:"paused",auto_reply:false}});
 expect(mocks.send).not.toHaveBeenCalled();
 expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint",expect.objectContaining({p_state:expect.not.objectContaining({handoffRequested:true})}));
});
it("preserves native progress on the next live inbound turn after an advisory handoff",async()=>{
 savedState=nativeCollected({ instances: { request: { id: "request", definitionId: "inquiry", versionId: "v1", stepId: "email", status: "waiting_input", facts: {} } }, focusId: "request" });
 await handleInboundMessage(message, queuedJob());
 expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({state:expect.objectContaining({runtime:expect.objectContaining({instances:expect.objectContaining({request:expect.objectContaining({stepId:"email"})})})})}));
});

 it("prepares WhatsApp persistence separately from Instagram for queue delivery", async () => {
  mocks.whatsappSend.mockResolvedValue({ ok: true, messageId: "wamid.reply" });
  const incoming = { ...message, channel: "whatsapp" as const, externalParticipantId: "355691234567", senderDisplayName: "Ana", contextMetadata: { whatsappPhoneNumberId: "123456" } };
  await handleInboundMessage(incoming, { ...queuedJob(), participant_id: incoming.externalParticipantId, payload: incoming });
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.whatsappSend).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_conversation: "conversation-a" }));
  expect(writes).toContainEqual(expect.objectContaining({ table: "messages", data: expect.objectContaining({ whatsapp_connection_id: "connection-a", direction: "inbound" }) }));
  expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ source: "whatsapp", customerIdentity: expect.objectContaining({ channel: "whatsapp" }) }));
 });

it("commits a non-pilot Instagram turn with a revision and lease before the queue sends it", async () => {
  
  mocks.rpc.mockImplementation(async (name, input) => name === "commit_process_checkpoint" ? checkpointReceipt(input) : { data: true, error: null });
  const job = { id: 1, business_id: "business-a", connection_id: "connection-a", participant_id: message.externalParticipantId, payload: message, status: "processing", lease_token: "lease-a", reply: null };
  await handleInboundMessage(message, job);
  expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_job: 1, p_token: "lease-a", p_revision: 0, p_conversation: "conversation-a" }));
  expect(writes.filter(w => w.table === "conversation_states" && w.operation === "upsert")).toEqual([]);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(job.status).toBe("prepared");
  expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ state: expect.objectContaining({ runtime: expect.objectContaining({ schemaVersion: 4, conversationId: "conversation-a" }), recentMessages: [] }), processTransport: expect.objectContaining({ revision: 0, leaseToken: "lease-a" }) }));
});
it.each(["stale_state", "lease_lost"])("W2 refuses to overwrite corrected state when a concurrent turn returns %s", async error => {
  mocks.rpc.mockImplementation(async (name: string) => name === "bind_workflow_inbound" ? { data: true, error: null } : { error: { message: error } });
  const before = structuredClone(savedState);
  const job = queuedJob();
  await expect(handleInboundMessage({ ...message, text: "Po" }, job)).rejects.toThrow("process_checkpoint_failed");
  expect(savedState).toEqual(before);
  expect(writes.filter(w => w.table === "conversation_states" && w.operation === "upsert")).toEqual([]);
  expect(mocks.send).not.toHaveBeenCalled(); expect(job.status).not.toBe("prepared");
});


it.each(["sent", "failed", "pending"])("passes only confirmed prompt delivery to the processor (%s)",async delivery_status=>{
 outboundResult={data:{body:"Ta konfirmojmë porosinë?",source:"agent",delivery_status},error:null};
 await handleInboundMessage({...message,text:"Po"},queuedJob());
 expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({deliveredReply:delivery_status==="sent"?"Ta konfirmojmë porosinë?":null}));
});
it("does not use a staff reply as approval of an older agent prompt",async()=>{
 outboundResult={data:{body:"Po",source:"staff",delivery_status:"sent"},error:null};
 await handleInboundMessage({...message,text:"Ok"},queuedJob());
 expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({deliveredReply:null}));
});
it("W1 continues after staff resume without a leftover handoff flag", async () => {
  savedState = nativeCollected({ handoffRequested: true });
  outboundResult = { data: { body: "Stafi po ndihmon", source: "staff", delivery_status: "sent" }, error: null };
  await handleInboundMessage({ ...message, text: "kerkesen e meparshme" }, queuedJob());
  expect(mocks.process.mock.calls[0][0].previousResponseId).toBeNull();
  expect(mocks.process.mock.calls[0][0].state.runtime.handoffRequested).toBe(false);
});
it("W1 refuses an unconfirmed previous prompt instead of consuming the next message", async () => {
  savedState = nativeCollected({ handoffRequested: true });
  deliveryAttempt = { status: "uncertain", reply: "Sqarim" };
  await expect(handleInboundMessage({ ...message, text: "kerkesen e meparshme" }, queuedJob())).rejects.toThrow("delivery_unverified");
  expect(mocks.process).not.toHaveBeenCalled();
});
it("stops before the processor if delivery evidence cannot be read",async()=>{
 outboundResult={data:null,error:{message:"unavailable"}};
 await expect(handleInboundMessage({...message,text:"Po"},queuedJob())).rejects.toThrow("Conversation history unavailable");
 expect(mocks.process).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
});

it.each(["sent", "uncertain", "prepared"])("checks the latest queue attempt even when an old identical reply was sent (%s)",async status=>{
 const body="Ta konfirmojmë porosinë?";
 outboundResult={data:{body,source:"agent",delivery_status:"sent"},error:null};
 deliveryAttempt={status,reply:body};
 if (status === "sent") {
   await handleInboundMessage({...message,text:"Po"},queuedJob());
   expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({deliveredReply:body}));
 } else {
   await expect(handleInboundMessage({...message,text:"Po"},queuedJob())).rejects.toThrow("delivery_unverified");
   expect(mocks.process).not.toHaveBeenCalled();
 }
});

it.each(["new", "pilot"])("requires the queue for live %s Instagram state even when routing can be tested without it", async () => {
  await expect(handleInboundMessage(message)).rejects.toThrow("workflow_queue_required");
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(writes.filter(w => w.table === "conversation_states")).toEqual([]);
});
it("rejects a leftover legacy snapshot instead of hydrating it on the live inbound path", async () => {
  savedState = { ...emptyState(), schemaVersion: 3 };
  await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("unsupported_stored_state");
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});
it.each(["instagram", "whatsapp"] as const)("passes queued %s native state to the coordinator without a legacy profile copy", async channel => {
  const incoming = { ...message, channel, contextMetadata: channel === "whatsapp" ? { whatsappPhoneNumberId: "123456" } : message.contextMetadata };
  await handleInboundMessage(incoming, { ...queuedJob(), payload: incoming });
  expect(mocks.from).not.toHaveBeenCalledWith("conversation_profiles");
  expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ source: channel, state: expect.objectContaining({ runtime: expect.objectContaining({ schemaVersion: 4 }) }) }));
  expect(mocks.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_revision: 0 }));
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.whatsappSend).not.toHaveBeenCalled();
});

it("persists every paused inbound without executing or sending, including queue batches", async () => {
  paused = true;
  const second = { ...message, externalMessageId: "paused-2", text: "Edhe një pyetje" };
  await handleInboundMessage(message, { ...queuedJob(), batch_payloads: [message, second] });
  const inbound = writes.filter(write => write.table === "messages" && (write.data as {direction:string}).direction === "inbound");
  expect(inbound.map(write => (write.data as {external_message_id:string}).external_message_id)).toEqual(["msg-a", "paused-2"]);
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalledWith("commit_process_checkpoint", expect.anything());
  expect(mocks.send).not.toHaveBeenCalled();
});
it("uses staff and paused customer history after reactivation without feeding it into fields", async () => {
  savedState = nativeCollected({ handoffRequested: true, instances: { order: { id: "order", definitionId: "order", versionId: "v1", stepId: "size", status: "handoff", facts: { size: { fieldId: "size", subject: "order", value: "L", revision: 1, eventId: "e", evidence: "L" } } } }, focusId: "order" });
  historyResult = { data: [
    { body: message.text, direction: "inbound", source: "customer", delivery_status: "delivered", external_message_id: message.externalMessageId },
    { body: "Mund të vazhdojmë porosinë", direction: "outbound", source: "staff", delivery_status: "sent", external_message_id: "staff-1" },
    { body: "Dua të ndryshoj adresën", direction: "inbound", source: "customer", delivery_status: "delivered", external_message_id: "paused-1" },
  ], error: null };
  await handleInboundMessage(message, queuedJob());
  expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ message: message.text, previousResponseId: null,
    state: expect.objectContaining({ runtime: expect.objectContaining({ handoffRequested: false, instances: expect.objectContaining({ order: expect.objectContaining({ facts: expect.objectContaining({ size: expect.objectContaining({ value: "L" }) }) }) }) }), recentMessages: [
      { role: "user", content: "Dua të ndryshoj adresën" }, { role: "assistant", content: "Mund të vazhdojmë porosinë", author: "staff" },
    ] }) }));
  expect(savedState.handoffRequested).toBe(true);
});
it("does not generate an answer with missing inbox context when history read fails", async () => {
  historyResult = { data: [], error: { message: "unavailable" } };
  await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("Conversation history unavailable");
  expect(writes.some(write => write.table === "messages" && (write.data as {direction:string}).direction === "inbound")).toBe(true);
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("recognizes staff ownership even when its reply is outside the bounded recent history", async () => {
  savedState = nativeCollected({ handoffRequested: true, instances: { order: { id: "order", definitionId: "order", versionId: "v1", stepId: "size", status: "handoff", facts: { size: { fieldId: "size", subject: "order", value: "L", revision: 1, eventId: "e", evidence: "L" } } } }, focusId: "order" });
  outboundResult = { data: { body: "Stafi ju përgjigjet", source: "staff", delivery_status: "sent" }, error: null };
  historyResult = { data: Array.from({length:10}, (_,i) => ({ body:`Pyetja ${i}`, source:"customer", direction:"inbound", delivery_status:"delivered", external_message_id:`paused-${i}` })), error:null };
  await handleInboundMessage(message, queuedJob());
  const params = mocks.process.mock.calls[0][0];
  expect(params.previousResponseId).toBeNull();
  expect(params.state.runtime).toMatchObject({ handoffRequested: false, instances: { order: { facts: { size: { value: "L" } } } } });
});

it.each(["uncertain", "prepared", "sending"])("does not consume a field after an unconfirmed prompt (%s)", async status => {
 savedState = nativeCollected({ instances: { order: { id: "order", definitionId: "order", versionId: "v1", stepId: "city", status: "waiting_input", facts: { size: { fieldId: "size", subject: "order", value: "L", revision: 1, eventId: "e", evidence: "L" } } } }, focusId: "order" });
 deliveryAttempt = { status, reply:"Në cilin qytet?" };
 await expect(handleInboundMessage({ ...message, text:"Tiranë" }, queuedJob())).rejects.toThrow("delivery_unverified");
 expect(mocks.process).not.toHaveBeenCalled();
});
it("C2 keeps native facts after staff resume and refuses an unconfirmed prompt", async () => {
 savedState = nativeCollected({ handoffRequested: true, instances: { service: { id: "service", definitionId: "service", versionId: "pinned", stepId: "details", status: "handoff", facts: { note: { fieldId: "note", subject: "service", value: "Keep", revision: 1, eventId: "e", evidence: "Keep" } } } }, focusId: "service" });
 outboundResult = { data: { body: "Stafi ju përgjigjet", source: "staff", delivery_status: "sent" }, error: null };
 await handleInboundMessage({ ...message, text: "po" }, queuedJob());
 expect(mocks.process.mock.calls[0][0].state.runtime).toMatchObject({ handoffRequested: false, instances: { service: { facts: { note: { value: "Keep" } } } } });
 deliveryAttempt = { status: "uncertain", reply: "Konfirmo" };
 await expect(handleInboundMessage({ ...message, text: "po" }, queuedJob())).rejects.toThrow("delivery_unverified");
});
it.each(["ignored", "failed", "sent"])("does not re-arm clarify after a settled queue attempt (%s)", async status => {
 savedState = nativeCollected({ instances: { order: { id: "order", definitionId: "order", versionId: "v1", stepId: "city", status: "waiting_input", facts: { size: { fieldId: "size", subject: "order", value: "L", revision: 1, eventId: "e", evidence: "L" } } } }, focusId: "order" });
 deliveryAttempt = { status, reply:"Në cilin qytet?" };
 await handleInboundMessage({ ...message, text:"Tiranë" }, queuedJob());
 expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ state:expect.objectContaining({ runtime: expect.objectContaining({ schemaVersion: 4 }) }) }));
});
it("does not treat the WhatsApp transport as a workflow channel field", async () => {
  const incoming = { ...message, channel: "whatsapp" as const, externalParticipantId: "355691234567", contextMetadata: { whatsappPhoneNumberId: "123456" } };
  await handleInboundMessage(incoming, { ...queuedJob(), participant_id: incoming.externalParticipantId, payload: incoming });
  expect(mocks.process.mock.calls[0][0].state.fields.channel).toBeUndefined();
});

it("records marketing preferences even while the conversation is paused", async () => {
  paused = true;
  await handleInboundMessage(message, queuedJob());
  expect(mocks.marketingReview).toHaveBeenCalledWith("business-a", expect.any(String));
  expect(mocks.process).not.toHaveBeenCalled();
});
it("a pure verified withdrawal preserves workflow state and avoids a second reply", async () => {
  mocks.marketingReview.mockResolvedValue({ decision: "unsubscribe", onlyWithdrawal: true });
  await handleInboundMessage(message, queuedJob());
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.rpc.mock.calls.some(([name]) => name === "commit_process_checkpoint")).toBe(false);
});
it("a withdrawal with a service question still runs the normal conversation", async () => {
  mocks.marketingReview.mockResolvedValue({ decision: "unsubscribe", onlyWithdrawal: false });
  await handleInboundMessage(message, queuedJob());
  expect(mocks.process).toHaveBeenCalledOnce();
});

// Characterization of each step of handleInboundMessage, written before it was split into named steps (P2-2).
describe("inbound steps", () => {
  const events = () => mocks.events.mock.calls.flatMap(([recorded]) => recorded as { capability: string; point: string; reason?: string; ref?: string }[]);

  describe("before anything is stored", () => {
    it("refuses to run inside an isolated test", async () => {
      const { runIsolated } = await import("@/lib/orchestration/isolated-run");
      await expect(runIsolated(() => handleInboundMessage(message, queuedJob()))).rejects.toThrow();
      expect(writes).toEqual([]);
    });
    it("skips a message without the receiving account, and one already handled outside the queue", async () => {
      await expect(handleInboundMessage({ ...message, contextMetadata: {} })).resolves.toEqual({ skipped: "account_missing" });
      webhookEvents.add("msg-a");
      await expect(handleInboundMessage(message)).resolves.toEqual({ skipped: "already_handled" });
      expect(writes).toEqual([]);
    });
    it("logs an unknown account outside the queue and retries it inside the queue", async () => {
      connectionMissing = true;
      await expect(handleInboundMessage(message)).resolves.toEqual({ skipped: "unknown_account" });
      expect(writes).toEqual([{ table: "integration_logs", operation: "insert", data: expect.objectContaining({ status: "unknown_account", error: "ig-a", business_id: null }) }]);
      await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("Queued connection unavailable");
    });
    it("refuses a queued job whose business, connection or participant is not the message's", async () => {
      for (const wrong of [{ business_id: "business-b" }, { connection_id: "connection-b" }, { participant_id: "someone-else" }])
        await expect(handleInboundMessage(message, { ...queuedJob(), ...wrong })).rejects.toThrow("Invalid queue identity");
      expect(writes).toEqual([]);
    });
    it("revokes a connection whose token cannot be read outside the queue and retries it inside the queue", async () => {
      mocks.decrypt.mockImplementation(() => { throw new Error("sealed"); });
      await expect(handleInboundMessage(message)).resolves.toEqual({ skipped: "token_unreadable" });
      expect(writes).toEqual([{ table: "instagram_connections", operation: "update", data: { status: "revoked", last_error: "decrypt_failed" } }]);
      await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("Queued token unavailable");
    });
  });

  describe("the conversation", () => {
    it("opens a new conversation that follows the business switch, with the sender's profile and its live state", async () => {
      newConversation = true;
      await handleInboundMessage(message, queuedJob());
      expect(mocks.profile).toHaveBeenCalledWith("customer-ig", "fake-meta-token");
      expect(writes.find(w => w.table === "conversations" && w.operation === "insert")?.data).toMatchObject({
        business_id: "business-a", instagram_participant_id: "customer-ig", instagram_connection_id: "connection-a", channel: "instagram",
        participant_username: "customer_ig", participant_display_name: "Klient Test", status: "active", auto_reply: null,
        last_message_preview: "Bluzë", unread_count: 1 });
      expect(writes.find(w => w.table === "conversation_states" && w.operation === "insert")?.data).toMatchObject({
        conversation_id: "conversation-a", business_id: "business-a", status: "in_progress", collected: initialSnapshot("business-a", "conversation-a", "live") });
      expect(mocks.process).toHaveBeenCalledOnce();
    });
    it("updates an open conversation without overwriting the sender's names with nothing", async () => {
      await handleInboundMessage({ ...message, senderUsername: "known_ig" }, queuedJob());
      expect(writes.find(w => w.table === "conversations" && w.operation === "update")?.data).toEqual({
        last_inbound_at: message.timestamp.toISOString(), last_message_at: message.timestamp.toISOString(), last_message_preview: "Bluzë", unread_count: 1,
        participant_username: "known_ig" });
      expect(mocks.profile).not.toHaveBeenCalled();
    });
    it("stops when no conversation could be opened: skipped outside the queue, retried inside it", async () => {
      newConversation = true; conversationInsertFails = true;
      await expect(handleInboundMessage(message)).resolves.toEqual({ skipped: "no_conversation" });
      await expect(handleInboundMessage(message, queuedJob())).rejects.toThrow("Queued conversation unavailable");
    });
    it("goes on when the profile photo cannot be refreshed", async () => {
      mocks.avatar.mockRejectedValue(new Error("meta down"));
      await handleInboundMessage(message, queuedJob());
      expect(mocks.avatar).toHaveBeenCalled();
      expect(mocks.process).toHaveBeenCalledOnce();
    });
  });

  describe("what the agent reads", () => {
    const media = (kind: "image" | "audio", url: string) => ({ kind, externalMediaId: null, sourceUrl: url, mimeType: null });
    it("gives the agent the turn's stored photos and the transcript of its voice message", async () => {
      mocks.behavior.mockResolvedValue({ voice: true });
      mocks.transcribe.mockResolvedValue([{ kind: "audio", transcript: "Dua një bluzë të kuqe" }]);
      const incoming = { ...message, attachments: [media("image", "https://cdn/a.jpg"), media("audio", "https://cdn/v.mp4")] };
      await handleInboundMessage(incoming, { ...queuedJob(), payload: incoming });
      expect(mocks.transcribe).toHaveBeenCalledWith("business-a", "conversation-a", "inbound-a");
      const { messageWithVoice } = await vi.importActual<typeof import("./voice-media")>("./voice-media");
      expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ hasPhoto: true, photoIds: ["inbound-a:0"],
        message: messageWithVoice("Bluzë", [{ kind: "audio", transcript: "Dua një bluzë të kuqe" }]) }));
      expect(events()).toEqual([expect.objectContaining({ capability: "customer.voice", point: "transcribed", reason: "audio" })]);
    });
    it("does not transcribe when the business does not let the agent hear voice messages", async () => {
      mocks.behavior.mockResolvedValue({ voice: false });
      const incoming = { ...message, attachments: [media("audio", "https://cdn/v.mp4")] };
      await handleInboundMessage(incoming, { ...queuedJob(), payload: incoming });
      expect(mocks.transcribe).not.toHaveBeenCalled();
      expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ message: "Bluzë", hasPhoto: false, photoIds: [] }));
    });
    it("passes what the customer shared as context, never as their message", async () => {
      mocks.sharedMedia.mockResolvedValue({ attachmentContext: "Postim i biznesit", productIds: ["product-1"], groundingHint: "Bluzë verore" });
      await handleInboundMessage(message, queuedJob());
      expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ message: "Bluzë", attachmentContext: "Postim i biznesit",
        referencedProductIds: ["product-1"], groundingHint: "Bluzë verore", mode: "production", source: "instagram", prospectSender: "customer_ig",
        customerIdentity: { conversationId: "conversation-a", instagramParticipantId: "customer-ig", instagramConnectionId: "connection-a", channel: "instagram" } }));
    });
  });

  describe("after the turn is committed", () => {
    const answered = (extra: Record<string, unknown>) => mocks.process.mockImplementation(async input => ({ ...nativeTurn(input), ...extra }));

    it("tells the owners about an unanswered question, and records when telling them failed", async () => {
      answered({ knowledgeGap: { question: "A dërgoni në Kosovë?", requestId: null, evidence: "Bluzë", acknowledged: true, handoff: false } });
      mocks.prepareReply.mockResolvedValue({ requestId: "request-1" });
      mocks.notifyGap.mockResolvedValue(true);
      await handleInboundMessage(message, queuedJob());
      expect(mocks.prepareReply).toHaveBeenCalledWith(expect.objectContaining({ id: 17 }), "conversation-a", 0, expect.anything(), "inbound-a");
      expect(mocks.notifyGap).toHaveBeenCalledWith("business-a", "conversation-a", { requestId: "request-1", question: "A dërgoni në Kosovë?", acknowledged: true, handoff: false, suspended: false });
      expect(events()).toEqual([]);
      mocks.notifyGap.mockRejectedValue(new Error("down"));
      await handleInboundMessage(message, queuedJob());
      expect(events()).toEqual([expect.objectContaining({ capability: "customer.knowledge_gap", point: "notify_failed", ref: "request:request-1" })]);
    });
    it("records an escalation against the customer's message and tells staff", async () => {
      const escalation = { reason: "unhappy", action: "handoff", evidence: "Bluzë" };
      answered({ escalation });
      mocks.prepareReply.mockResolvedValue(null);
      mocks.notifyStaff.mockResolvedValue(undefined);
      await handleInboundMessage(message, queuedJob());
      expect(events()).toEqual([expect.objectContaining({ capability: "customer.escalation", point: "handed_off", reason: "unhappy", ref: "message:inbound-a" })]);
      expect(mocks.notifyStaff).toHaveBeenCalledWith("business-a", "conversation-a", escalation);
    });
    it("notes buying interest on the conversation, and records a failed store", async () => {
      answered({ interest: { kind: "price", summary: "Çmimi i bluzës" } });
      mocks.prepareReply.mockResolvedValue(null);
      await handleInboundMessage(message, queuedJob());
      expect(mocks.rpc).toHaveBeenCalledWith("note_conversation_interest", { p_business: "business-a", p_conversation: "conversation-a", p_interest: "Çmimi i bluzës" });
      expect(events()).toEqual([expect.objectContaining({ capability: "customer.lead", point: "recorded", reason: "price" })]);
      mocks.events.mockClear();
      const rpc = mocks.rpc.getMockImplementation()!;
      mocks.rpc.mockImplementation(async (name, input) => name === "note_conversation_interest" ? { data: null, error: { message: "down" } } : rpc(name, input));
      await handleInboundMessage(message, queuedJob());
      expect(events()).toEqual([expect.objectContaining({ capability: "customer.lead", point: "failed", reason: "store_failed" })]);
    });
    it("does not react to a turn that waits for the owner", async () => {
      answered({ suspended: true, reply: "" });
      mocks.prepareReply.mockResolvedValue(null);
      await handleInboundMessage(message, queuedJob());
      expect(mocks.aiReaction).not.toHaveBeenCalled();
    });
  });

  describe("a turn the agent does not answer", () => {
    it("still notes buying interest from the customer's message and the recent conversation", async () => {
      auto = false;
      duplicateResult = { data: [{ direction: "inbound", source: "customer", body: "Bluzë" }, { direction: "outbound", source: "staff", body: "Përshëndetje" }, { direction: "inbound", source: "customer", body: "Sa kushton?" }], error: null } as never;
      mocks.interest.mockResolvedValue({ kind: "price", summary: "Çmimi" });
      await expect(handleInboundMessage(message, queuedJob())).resolves.toEqual({ skipped: "auto_reply_off" });
      expect(mocks.interest).toHaveBeenCalledWith("Bluzë", [{ role: "user", content: "Sa kushton?" }, { role: "assistant", content: "Përshëndetje" }]);
      expect(mocks.rpc).toHaveBeenCalledWith("note_conversation_interest", { p_business: "business-a", p_conversation: "conversation-a", p_interest: "Çmimi" });
      expect(mocks.process).not.toHaveBeenCalled();
    });
    it("stores nothing more when there is no interest or no text", async () => {
      auto = false;
      mocks.interest.mockResolvedValue(null);
      duplicateResult = { data: [], error: null } as never;
      await handleInboundMessage(message, queuedJob());
      await handleInboundMessage({ ...message, text: "  " }, queuedJob());
      expect(mocks.interest).toHaveBeenCalledOnce();
      expect(mocks.rpc).not.toHaveBeenCalledWith("note_conversation_interest", expect.anything());
    });
  });
});
