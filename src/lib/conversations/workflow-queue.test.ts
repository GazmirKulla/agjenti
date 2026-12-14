import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), handle: vi.fn(), send: vi.fn(), sendImage: vi.fn(), writes: [] as unknown[], filters: [] as unknown[], record: vi.fn(), notify: vi.fn(), notifySend: vi.fn() }));
vi.mock("./escalation", () => ({ notifyStaffOfUnansweredCustomer: m.notify, notifyStaffOfUnconfirmedReply: m.notifySend }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc, from: m.from }) }));
vi.mock("./handle-inbound", () => ({ handleInboundMessage: m.handle }));
vi.mock("@/lib/tracking/events", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/tracking/events")>()), recordCapabilityEvents: m.record }));
vi.mock("@/lib/instagram/send", () => ({ sendInstagramText: m.send, sendInstagramImage: m.sendImage }));
vi.mock("@/lib/crypto/tokens", () => ({ decryptSecret: () => "test-token" }));
import { runWorkflowQueue, enqueueWorkflowMessage, replyLatency } from "./workflow-queue";
import { prepareWorkflowReply } from "./workflow-reply";
import type { AgentTurnResult } from "./process-agent-turn";
import type { NormalizedIncomingMessage } from "@/lib/instagram/types";
import { InboundPersistenceError } from "./inbound-persistence-error";
import { initialSnapshot } from "@/lib/orchestration/contracts";
const business = "00000000-0000-4000-8000-000000004101";
const job = { process_runtime: true, id: 1, business_id: business, connection_id: "connection", participant_id: "person", lease_token: "lease", reply: "Saved answer", status: "prepared", payload: { channel: "instagram", timestamp: new Date().toISOString() } };
beforeEach(() => {
    vi.clearAllMocks();
    m.notifySend.mockResolvedValue(true);
    m.writes = [];
    m.filters = [];
    
    const chain = { select: () => chain, eq: (...v: unknown[]) => { m.filters.push(v); return chain; }, neq: () => chain, maybeSingle: async () => ({ data: { id: "connection", business_id: business, ig_user_id: "account", access_token_ciphertext: "sealed", status: "connected", last_inbound_at: new Date(Date.now() - 48 * 3600000).toISOString() }, error: null }), upsert: (...v: unknown[]) => { m.writes.push(v); return chain; }, update: (v: unknown) => { m.writes.push(v); return chain; }, throwOnError: async () => ({ error: null }), then: (f: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(f) };
    m.from.mockReturnValue(chain);
    m.send.mockResolvedValue({ ok: true, messageId: "sent" });
    m.handle.mockReset();
    m.rpc.mockReset();
    m.rpc.mockResolvedValue({ data: 0, error: null });
});
it("commits a process reply through the process transaction instead of the legacy state writer", async () => {
    const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
    const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
    m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state }, error: null });
    const turn = { nextState: { runtime: state }, reply: "Review", processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "Start" }, expectedRevision: 4, targetIds: ["offer"] } } as unknown as AgentTurnResult;
    await prepareWorkflowReply(queued, "conversation", 4, turn);
    expect(m.rpc).toHaveBeenCalledOnce();
    expect(m.rpc).toHaveBeenCalledWith("commit_process_checkpoint", expect.objectContaining({ p_state: state, p_revision: 4, p_targets: ["offer"], p_reply: "Review" }));
    expect(queued).toMatchObject({ status: "prepared", process_runtime: true });
});
it("does not expose a process reply after failed persistence or accept a test snapshot as live", async () => {
    const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
    const state = { ...initialSnapshot(business, "conversation", "live"), revision: 1 };
    const turn = { nextState: { runtime: state }, reply: "Review", processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "Start" }, expectedRevision: 0, targetIds: [] } } as unknown as AgentTurnResult;
    m.rpc.mockResolvedValue({ error: { code: "P0001" } });
    await expect(prepareWorkflowReply(queued, "conversation", 0, turn)).rejects.toThrow("process_checkpoint_failed");
    expect(queued.status).toBe("processing");
    m.rpc.mockClear(); state.mode = "test";
    await expect(prepareWorkflowReply(queued, "conversation", 0, turn)).rejects.toThrow("Invalid process delivery envelope");
    expect(m.rpc).not.toHaveBeenCalled();
});
it("sends persisted replies after recovery without regenerating or advancing state", async () => {
    m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    expect(await runWorkflowQueue()).toBe(1);
    expect(m.handle).not.toHaveBeenCalled();
    expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ body: "Saved answer" }));
    expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: true, p_external: "sent" }));
});
describe("a customer's message that fails every attempt (MF-65)", () => {
    const failing = (attempts: number) => ({ ...structuredClone(job), status: "processing", attempts, operation_kind: "inbound", conversation_id: "conversation-1" });
    const run = async (claimed: unknown) => {
        m.rpc.mockResolvedValueOnce({ data: [claimed], error: null }).mockResolvedValue({ data: 0, error: null });
        m.handle.mockRejectedValueOnce(new Error("boom"));
        await runWorkflowQueue(1);
    };
    const points = () => m.record.mock.calls.flatMap(call => call[0] as { capability: string; point: string; reason?: string }[]);
    it("records the last failure with its cause and tells the owners, so the customer is not left unseen", async () => {
        m.notify.mockResolvedValue(true);
        await run(failing(3));
        expect(points()).toEqual(expect.arrayContaining([
            expect.objectContaining({ capability: "customer.reply", point: "attempt_failed", reason: "turn_failed", conversationId: "conversation-1" }),
            expect.objectContaining({ capability: "customer.reply", point: "failed", reason: "turn_failed", conversationId: "conversation-1" }),
            expect.objectContaining({ capability: "customer.escalation", point: "notified", reason: "reply_failed" }),
        ]));
        expect(m.notify).toHaveBeenCalledWith(business, "conversation-1", 1);
    });
    it("waits for the retries before telling anyone", async () => {
        await run(failing(2));
        expect(points().map(p => p.point)).toEqual(["attempt_failed"]);
        expect(m.notify).not.toHaveBeenCalled();
    });
    it("records a notice that could not be given instead of claiming it", async () => {
        m.notify.mockRejectedValue(new Error("attention_notice_failed"));
        await run(failing(3));
        expect(points()).toEqual(expect.arrayContaining([expect.objectContaining({ capability: "customer.escalation", point: "notify_failed", reason: "notify_failed" })]));
    });
    it("never tells the owners about a staff send or a test turn", async () => {
        await run({ ...failing(3), operation_kind: "staff" });
        expect(m.notify).not.toHaveBeenCalled();
    });
});
it("never sends when another worker owns the lease", async () => {
    m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: false, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.send).not.toHaveBeenCalled();
});
it("pauses ambiguous delivery via the atomic completion RPC instead of resending", async () => {
    m.send.mockResolvedValue({ ok: false, error: "timeout" });
    m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: false, p_error: "timeout" }));
    // That receipt pauses the conversation, so the owners are told why the Agent stopped.
    expect(m.notifySend).toHaveBeenCalledOnce();
    expect(m.notify).not.toHaveBeenCalled();
});
it("does not expose a reply as prepared if the atomic commit fails", async () => {
    const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
    m.rpc.mockResolvedValue({ error: { message: "stale_state" } });
    await expect(prepareWorkflowReply(queued, "conversation", 4, { nextState: {}, reply: "Answer" } as AgentTurnResult)).rejects.toThrow();
    expect(queued.status).toBe("processing");
});
it("persists inbound events with idempotency before processing", async () => {
    
    const message = { channel: "instagram", externalMessageId: "event", externalParticipantId: "person", contextMetadata: { instagramAccountId: "account" }, timestamp: new Date(), rawPayload: {}, attachments: [] } as unknown as NormalizedIncomingMessage;
    expect(await enqueueWorkflowMessage(message)).toBe(true);
    expect(m.writes).toContainEqual([expect.objectContaining({ participant_id: "person", external_id: "event", business_id: business }), { onConflict: "connection_id,external_id", ignoreDuplicates: true }]);
});
it("leaves a turn the customer's newer messages rejoined in the queue, without ignoring or sending it", async () => {
    m.rpc.mockResolvedValueOnce({ data: [{ ...structuredClone(job), status: "processing", operation_kind: "inbound" }], error: null }).mockResolvedValue({ data: [], error: null });
    m.handle.mockImplementationOnce(async (_message: unknown, claimed: { status: string }) => { claimed.status = "queued"; return { skipped: "newer_message" }; });
    await runWorkflowQueue();
    expect(m.writes).not.toContainEqual(expect.objectContaining({ status: "ignored" }));
    expect(m.send).not.toHaveBeenCalled();
});
it("claims every tenant independently of the shared workflow pilot", async () => {
    
    m.rpc.mockResolvedValue({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.rpc).toHaveBeenCalledWith("claim_workflow_transport", { p_businesses: null, p_test_user: null, p_test_stream: null, p_fragments: true });
});

it("fails closed when the fragment-aware SQL protocol is unavailable", async () => {
 m.rpc.mockResolvedValue({error:{message:'function unavailable'}});
 await expect(runWorkflowQueue()).rejects.toThrow('Queue claim failed');
 expect(m.rpc).toHaveBeenCalledOnce();
 expect(m.handle).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

it("rejects legacy state before any persistence or send", async () => {
 const queued={...job,status:"processing",payload:job.payload as unknown as NormalizedIncomingMessage};
 await expect(prepareWorkflowReply(queued,"conversation",0,{nextState:{},reply:"Reply"} as AgentTurnResult)).rejects.toThrow("Native process checkpoint required");
 expect(m.rpc).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});
it("does not deliver a queued legacy agent reply", async () => {
 m.rpc.mockResolvedValueOnce({data:[{...job,process_runtime:false}],error:null}).mockResolvedValue({data:[],error:null});
 await runWorkflowQueue(1);
 expect(m.send).not.toHaveBeenCalled();
 expect(m.rpc).not.toHaveBeenCalledWith("begin_workflow_send",expect.anything());
});

it("queues WhatsApp durably even outside the Instagram pilot", async () => {
 
 const message = { channel: "whatsapp", externalMessageId: "wamid.1", externalParticipantId: "355691234567", contextMetadata: { whatsappPhoneNumberId: "123456" }, timestamp: new Date(), rawPayload: {}, attachments: [] } as unknown as NormalizedIncomingMessage;
 expect(await enqueueWorkflowMessage(message)).toBe(true);
 expect(m.from).toHaveBeenCalledWith("whatsapp_connections");
 expect(m.filters).toContainEqual(["phone_number_id", "123456"]);
 expect(m.writes).toContainEqual([expect.objectContaining({ channel: "whatsapp", connection_id: "connection" }), expect.objectContaining({ ignoreDuplicates: true })]);
});
it("does not send a WhatsApp reply after the customer service window expires", async () => {
 const expired = { ...structuredClone(job), payload: { channel: "whatsapp", timestamp: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() } };
 m.rpc.mockResolvedValueOnce({ data: [expired], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
 await runWorkflowQueue();
 expect(m.send).not.toHaveBeenCalled();
 expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: false, p_error: "Dritarja 24-orëshe ka mbaruar." }));
});

it("retains a failed inbound for retry, then sends only after recovery prepares it", async () => {
 const processing = { ...structuredClone(job), status: "processing", reply: null };
 const failure = new InboundPersistenceError("workflow-job:1", "message_insert", "57014");
 m.handle.mockRejectedValueOnce(failure);
 m.rpc.mockResolvedValueOnce({ data: [processing], error: null }).mockResolvedValueOnce({ data: [], error: null });
 const before = Date.now();
 expect(await runWorkflowQueue()).toBe(0);
 expect(m.send).not.toHaveBeenCalled();
 expect(m.rpc).not.toHaveBeenCalledWith("begin_workflow_send", expect.anything());
 expect(m.writes).toEqual([expect.objectContaining({ error: failure.message, leased_until: expect.any(String) })]);
 expect(Date.parse((m.writes[0] as { leased_until: string }).leased_until)).toBeGreaterThanOrEqual(before + 30000);
 expect(processing.status).toBe("processing");

 // The database reclaims the same persisted job with a new lease after backoff.
 const recovered = { ...processing, lease_token: "new-lease" };
 m.handle.mockImplementationOnce(async (_message, claimed) => { claimed.status = "prepared"; claimed.reply = "Saved after retry"; });
 m.rpc.mockResolvedValueOnce({ data: [recovered], error: null })
   .mockResolvedValueOnce({ data: true, error: null })
   .mockResolvedValueOnce({ data: null, error: null })
   .mockResolvedValueOnce({ data: [], error: null });
 expect(await runWorkflowQueue()).toBe(1);
 expect(m.send).toHaveBeenCalledOnce();
 expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ body: "Saved after retry" }));
 expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_token: "new-lease", p_ok: true }));
});

it("does not persist arbitrary exception details in queue diagnostics", async () => {
 m.handle.mockRejectedValueOnce(new Error("private credential"));
 m.rpc.mockResolvedValueOnce({ data: [{ ...job, status: "processing" }], error: null }).mockResolvedValueOnce({ data: [], error: null });
 await runWorkflowQueue();
 expect(m.writes).toContainEqual(expect.objectContaining({ error: "Workflow processing failed" }));
 expect(JSON.stringify(m.writes)).not.toContain("private credential");
 expect(m.send).not.toHaveBeenCalled();
});

it("wakes after the quiet interval without consuming the job budget or replying early", async () => {
 vi.useFakeTimers();
 try {
  m.rpc.mockResolvedValueOnce({ data: [], error: null })
   .mockResolvedValueOnce({ data: 3000, error: null })
   .mockResolvedValueOnce({ data: [{ ...job, status: "processing" }], error: null })
   .mockResolvedValueOnce({ data: true, error: null })
   .mockResolvedValueOnce({ data: null, error: null });
  m.handle.mockImplementationOnce(async (_message, claimed) => { claimed.status = "prepared"; });
  const running = runWorkflowQueue(1);
  await vi.advanceTimersByTimeAsync(2999);
  expect(m.handle).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await running).toBe(1);
  expect(m.handle).toHaveBeenCalledOnce();
  expect(m.send).toHaveBeenCalledOnce();
 } finally { vi.useRealTimers(); }
});

it("private quiet-window wakeups are scoped and never dispatch a live handler", async () => {
 vi.useFakeTimers();
 try {
  m.rpc.mockResolvedValueOnce({data:[],error:null}).mockResolvedValueOnce({data:3000,error:null})
   .mockResolvedValueOnce({data:[],error:null}).mockResolvedValueOnce({data:0,error:null});
  const scope={businessId:business,userId:'owner',streamId:'private-stream'};
  const running=runWorkflowQueue(1,scope);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await running).toBe(0);
  expect(m.rpc).toHaveBeenCalledWith('workflow_fragment_wait_ms',{p_businesses:[business],p_test_user:'owner',p_test_stream:'private-stream'});
  expect(m.rpc).toHaveBeenCalledWith('claim_workflow_transport',{p_businesses:[business],p_test_user:'owner',p_test_stream:'private-stream',p_fragments:true});
  expect(m.rpc).not.toHaveBeenCalledWith('claim_workflow_inbound_batch',expect.anything());
  expect(m.handle).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
 } finally { vi.useRealTimers(); }
});

it("retries only the receipt commit after a database timeout, never the provider send", async () => {
 m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null })
  .mockResolvedValueOnce({ data: true, error: null })
  .mockResolvedValueOnce({ error: { message: "timeout after commit" } })
  .mockResolvedValueOnce({ error: null });
 expect(await runWorkflowQueue(1)).toBe(1);
 expect(m.send).toHaveBeenCalledTimes(1);
 expect(m.rpc.mock.calls.filter(([name]) => name === "finish_workflow_send")).toHaveLength(2);
 expect(m.writes).toEqual([]);
});
it("does not mark delivery successful when the provider omits its receipt", async () => {
 m.send.mockResolvedValue({ ok: true });
 m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ error: null });
 await runWorkflowQueue(1);
 expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: false, p_external: null }));
});

it("tags only the persisted staff operation using the current conversation window", async () => {
 const staff = { ...structuredClone(job), operation_kind: "staff", conversation_id: "conversation", operator_user_id: "operator" };
 m.rpc.mockResolvedValueOnce({data:[staff],error:null}).mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:[],error:null});
 await runWorkflowQueue();
 expect(m.send).toHaveBeenCalledWith(expect.objectContaining({humanAgent: {lastInboundAt: expect.any(String)}}));
 expect(m.filters).toContainEqual(["id", "conversation"]);
});
it("a staff message on Instagram goes with its *bold* as bold letters, as the agent's does", async () => {
 const staff = { ...structuredClone(job), operation_kind: "staff", conversation_id: "conversation", operator_user_id: "operator",
   reply: "Bateria zgjat *2–3 muaj*.\n\n• Përdorim normal", payload: { ...structuredClone(job).payload, channel: "instagram" } };
 m.rpc.mockResolvedValueOnce({data:[staff],error:null}).mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:[],error:null});
 await runWorkflowQueue();
 expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ body: "Bateria zgjat 𝟮–𝟯 𝗺𝘂𝗮𝗷.\n\n• Përdorim normal" }));
});
it("sends a staff photo as an image with its caption, not as text", async () => {
 m.sendImage.mockResolvedValue({ ok: true, messageId: "photo" });
 const staff = { ...structuredClone(job), operation_kind: "staff", conversation_id: "conversation", operator_user_id: "operator", reply: "Ja si do dalë",
   payload: { ...structuredClone(job).payload, media: { kind: "image", url: "https://store.test/p.jpg" } } };
 m.rpc.mockResolvedValueOnce({data:[staff],error:null}).mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:[],error:null});
 await runWorkflowQueue();
 expect(m.sendImage).toHaveBeenCalledWith(expect.objectContaining({ url: "https://store.test/p.jpg", caption: "Ja si do dalë", humanAgent: { lastInboundAt: expect.any(String) } }));
 expect(m.send).not.toHaveBeenCalled();
 expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: true, p_external: "photo" }));
});
it("never extends the Instagram AI window even if a send lease is granted", async () => {
 const expired = {...structuredClone(job), payload: {channel:"instagram", timestamp:new Date(Date.now()-48*3600000).toISOString()}};
 m.rpc.mockResolvedValueOnce({data:[expired],error:null}).mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:[],error:null});
 await runWorkflowQueue(); expect(m.send).not.toHaveBeenCalled();
});
const photoProduct = "00000000-0000-4000-8000-000000004201";
it("fixes the reply photos in the database after the reply commit, which checks each belongs to its product", async () => {
    const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
    const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
    const fixed = [{ kind: "image", productId: photoProduct, url: "https://cdn.test/a.jpg" }];
    m.rpc.mockResolvedValueOnce({ data: { replayed: false, revision: 5, state }, error: null }).mockResolvedValueOnce({ data: fixed, error: null });
    const turn = { nextState: { runtime: state }, reply: "Ja", productPhotos: [{ productId: photoProduct, url: "https://model-or-stale.test/x.jpg" }],
        processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "Start" }, expectedRevision: 4, targetIds: [] } } as unknown as AgentTurnResult;
    await prepareWorkflowReply(queued, "conversation", 4, turn);
    expect(m.rpc).toHaveBeenLastCalledWith("attach_workflow_reply_media", { p_business: business, p_job: 1, p_token: "lease", p_products: [{ productId: photoProduct, url: "https://model-or-stale.test/x.jpg" }] });
    expect(queued).toMatchObject({ status: "prepared", reply_media: fixed });
});
it("sends the reply as text when the database does not confirm the photos", async () => {
    const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
    const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
    m.rpc.mockResolvedValueOnce({ data: { replayed: false, revision: 5, state }, error: null }).mockResolvedValueOnce({ data: null, error: { code: "P0001" } });
    const turn = { nextState: { runtime: state }, reply: "Ja", productPhotos: [{ productId: photoProduct, url: "https://cdn.test/a.jpg" }],
        processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "Start" }, expectedRevision: 4, targetIds: [] } } as unknown as AgentTurnResult;
    await prepareWorkflowReply(queued, "conversation", 4, turn);
    expect(queued).toMatchObject({ status: "prepared", reply_media: null });
});
it("sends the prepared text, then each fixed photo without a caption, and completes with the last receipt", async () => {
    m.sendImage.mockResolvedValue({ ok: true, messageId: "photo" });
    const prepared = { ...structuredClone(job), reply_media: [{ kind: "image", productId: photoProduct, url: "https://cdn.test/a.jpg" }] };
    m.rpc.mockResolvedValueOnce({ data: [prepared], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ body: "Saved answer" }));
    expect(m.sendImage).toHaveBeenCalledWith(expect.objectContaining({ url: "https://cdn.test/a.jpg" }));
    expect(m.sendImage.mock.calls[0][0]).not.toHaveProperty("caption");
    expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: true, p_external: "photo" }));
});
it("never sends photos a prepared job carries in a malformed shape", async () => {
    const prepared = { ...structuredClone(job), reply_media: [{ kind: "image", productId: photoProduct, url: "javascript:alert(1)" }] };
    m.rpc.mockResolvedValueOnce({ data: [prepared], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.send).toHaveBeenCalledOnce();
    expect(m.sendImage).not.toHaveBeenCalled();
});
it("marks the Instagram connection for reconnection when Meta rejects the token, and still stores the receipt", async () => {
    m.send.mockResolvedValue({ ok: false, error: "Token i Instagramit është i pavlefshëm.", code: "token_revoked" });
    m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(m.writes).toContainEqual(expect.objectContaining({ status: "expired", last_error: "token_rejected: meta_190" }));
    expect(m.filters).toContainEqual(["status", "connected"]);
    expect(m.rpc).toHaveBeenCalledWith("finish_workflow_send", expect.objectContaining({ p_ok: false }));
});
it("leaves the connection as it is after an ordinary send failure", async () => {
    m.send.mockResolvedValue({ ok: false, error: "Instagram API error (400)" });
    m.rpc.mockResolvedValueOnce({ data: [structuredClone(job)], error: null }).mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
    await runWorkflowQueue();
    expect(m.writes).not.toContainEqual(expect.objectContaining({ status: "expired" }));
});
describe("a turn suspended for missing knowledge", () => {
    const gapTurn = (state: ReturnType<typeof initialSnapshot>, extra: Partial<AgentTurnResult> = {}) => ({ nextState: { runtime: state }, reply: "",
        processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "A dërgoni në Kosovë?" }, expectedRevision: 4, targetIds: [] },
        knowledgeGap: { question: "A bëjmë dërgesa në Kosovë?", requestId: null, evidence: "dërgoni në Kosovë", acknowledged: false, handoff: false }, suspended: true, ...extra }) as unknown as AgentTurnResult;
    it("commits the checkpoint and the owner's question together, with no reply to send", async () => {
        const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
        const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state, gap: { requestId: "request", created: true, linkId: "link" } }, error: null });
        const gap = await prepareWorkflowReply(queued, "conversation", 4, gapTurn(state), "message");
        expect(m.rpc).toHaveBeenCalledOnce();
        const [name, args] = m.rpc.mock.calls[0];
        expect(name).toBe("commit_process_knowledge_gap");
        expect(args).toMatchObject({ p_reply: null, p_targets: [], p_message: "message", p_acknowledged: false, p_handoff: false,
            p_gap: { question: "A bëjmë dërgesa në Kosovë?", requestId: null } });
        expect(queued).toMatchObject({ status: "suspended", reply: null });
        expect(gap).toEqual({ requestId: "request", created: true, linkId: "link" });
    });
    it("sends the further unanswered questions of the message in the same commit, and none when there are none", async () => {
        const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
        const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state, gap: { requestId: "request", created: true, linkId: "link" } }, error: null });
        const more = [{ question: "A e montoni ju?", requestId: null }];
        await prepareWorkflowReply(queued, "conversation", 4, gapTurn(state, { knowledgeGap: { question: "A bëjmë dërgesa në Kosovë?", requestId: null, evidence: "dërgoni në Kosovë", acknowledged: false, handoff: false, more } } as never), "message");
        expect(m.rpc.mock.calls[0][1]).toMatchObject({ p_gap: { question: "A bëjmë dërgesa në Kosovë?", requestId: null, more } });
        m.rpc.mockClear();
        await prepareWorkflowReply({ ...queued }, "conversation", 4, gapTurn(state), "message");
        expect(m.rpc.mock.calls[0][1].p_gap).not.toHaveProperty("more");
    });
    it("records the gap and the silence once, naming the customer's message so Shëndeti opens the conversation on it", async () => {
        const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        const turn = gapTurn(state, { capabilityEvents: [{ capability: "customer.knowledge_gap", conversationId: "conversation", ref: "job:1:customer", point: "suspended" }] } as Partial<AgentTurnResult>);
        const message = "11111111-2222-4333-8444-555555555555";
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state, gap: { requestId: "request", created: true, linkId: "link" } }, error: null });
        await prepareWorkflowReply({ ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage }, "conversation", 4, turn, message);
        expect(m.record).toHaveBeenCalledExactlyOnceWith([
            expect.objectContaining({ capability: "customer.knowledge_gap", point: "suspended", ref: `message:${message}` }),
            expect.objectContaining({ capability: "customer.reply", point: "suspended", reason: "awaiting_knowledge", ref: `message:${message}` }),
        ]);
        m.record.mockClear();
        m.rpc.mockResolvedValue({ data: { replayed: true, revision: 5, state, gap: { requestId: "request", created: false, linkId: "link" } }, error: null });
        await prepareWorkflowReply({ ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage }, "conversation", 4, turn, message);
        expect(m.record).not.toHaveBeenCalled();
    });
    it("refuses silence that would leave a process question, approval or handoff unsaid", async () => {
        const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        for (const extra of [{ processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "x" }, expectedRevision: 4, targetIds: ["wait"] } }, { handoff: true }, { knowledgeGap: undefined }]) {
            const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
            await expect(prepareWorkflowReply(queued, "conversation", 4, gapTurn(state, extra as Partial<AgentTurnResult>))).rejects.toThrow("Invalid suspended turn");
            expect(queued.status).toBe("processing");
        }
        expect(m.rpc).not.toHaveBeenCalled();
    });
    it("keeps a partial answer sendable and records its question with it", async () => {
        const queued = { ...job, status: "processing", payload: job.payload as unknown as NormalizedIncomingMessage };
        const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state, gap: { requestId: "request", created: false, linkId: "link" } }, error: null });
        await prepareWorkflowReply(queued, "conversation", 4, gapTurn(state, { suspended: undefined, reply: "Çmimi është 20 €." }), null);
        expect(m.rpc).toHaveBeenCalledWith("commit_process_knowledge_gap", expect.objectContaining({ p_reply: "Çmimi është 20 €.", p_message: null }));
        expect(queued).toMatchObject({ status: "prepared", reply: "Çmimi është 20 €." });
    });
});
describe("a resume after the owner answered", () => {
    const resumeTurn = (state: ReturnType<typeof initialSnapshot>, answered: boolean, linkId = "link-1") => ({ nextState: { runtime: state }, reply: answered ? "Po, dërgojmë." : "",
        processCheckpoint: { event: { id: "event", actor: "customer", businessId: business, conversationId: "conversation", message: "" }, expectedRevision: 4, targetIds: [] },
        knowledgeResume: { linkId, answered } }) as unknown as AgentTurnResult;
    const resumeJob = () => ({ ...job, status: "processing", knowledge_link_id: "link-1", payload: job.payload as unknown as NormalizedIncomingMessage });
    it("commits the reply and closes the wait in one transaction", async () => {
        const queued = resumeJob(); const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state }, error: null });
        await prepareWorkflowReply(queued, "conversation", 4, resumeTurn(state, true));
        expect(m.rpc).toHaveBeenCalledWith("commit_knowledge_resume", expect.objectContaining({ p_link: "link-1", p_reply: "Po, dërgojmë." }));
        expect(m.rpc.mock.calls[0][1]).not.toHaveProperty("p_targets");
        expect(queued).toMatchObject({ status: "prepared", reply: "Po, dërgojmë." });
    });
    it("sends nothing when the customer no longer needed it", async () => {
        const queued = resumeJob(); const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        m.rpc.mockResolvedValue({ data: { replayed: false, revision: 5, state }, error: null });
        await prepareWorkflowReply(queued, "conversation", 4, resumeTurn(state, false));
        expect(m.rpc).toHaveBeenCalledWith("commit_knowledge_resume", expect.objectContaining({ p_link: "link-1", p_reply: null }));
        expect(queued.status).toBe("processing");
    });
    it("refuses a resume turn for another job's wait", async () => {
        const queued = resumeJob(); const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
        await expect(prepareWorkflowReply(queued, "conversation", 4, resumeTurn(state, true, "other-link"))).rejects.toThrow("Invalid knowledge resume");
        expect(m.rpc).not.toHaveBeenCalled();
    });
});

it("commits a successful silent turn without a prepared reply or a send", async () => {
    const state = { ...initialSnapshot(business, "conversation", "live"), revision: 5 };
    const queued = { ...job, status: "processing", operation_kind: "inbound" as const, payload: job.payload as unknown as NormalizedIncomingMessage };
    const turn = { nextState: { runtime: state }, reply: "", noReply: true,
        processCheckpoint: { event: { id: "job:1:reply", actor: "customer", businessId: business, conversationId: "conversation", message: "Thanks, that's all." }, expectedRevision: 4, targetIds: [] },
        capabilityEvents: [{ capability: "customer.reply", point: "no_reply", reason: "conversation_closed" }] } as unknown as AgentTurnResult;
    m.rpc.mockResolvedValueOnce({ data: [queued], error: null }).mockResolvedValueOnce({ data: { replayed: false, revision: 5, state }, error: null });
    m.handle.mockImplementationOnce(async (_message, claimed) => { await prepareWorkflowReply(claimed, "conversation", 4, turn); });
    expect(await runWorkflowQueue(1)).toBe(1);
    expect(m.rpc).toHaveBeenCalledWith("commit_process_silent_turn", expect.objectContaining({ p_revision: 4, p_state: state }));
    expect(m.rpc).not.toHaveBeenCalledWith("finish_workflow_send", expect.anything());
    expect(m.send).not.toHaveBeenCalled();
    expect(m.writes).toHaveLength(0);
    expect(m.record).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ point: "no_reply" })]);
});
describe("what Shëndeti can trace back to a conversation", () => {
    const recorded = () => m.record.mock.calls.flatMap(call => call[0] as { point: string; conversationId?: string; durationMs?: number }[]);
    it("names the conversation of a message the Agent did not answer", async () => {
        m.rpc.mockResolvedValueOnce({ data: [{ ...structuredClone(job), status: "processing", operation_kind: "inbound", conversation_id: "conversation-2" }], error: null }).mockResolvedValue({ data: 0, error: null });
        m.handle.mockResolvedValueOnce({ skipped: "auto_reply_off" });
        await runWorkflowQueue(1);
        expect(recorded()).toEqual([expect.objectContaining({ point: "ignored", reason: "auto_reply_off", conversationId: "conversation-2" })]);
    });
    it("records how long the customer waited for a sent reply", async () => {
        const asked = new Date(Date.now() - 4000).toISOString();
        m.rpc.mockResolvedValueOnce({ data: [{ ...structuredClone(job), payload: { channel: "instagram", timestamp: asked }, conversation_id: "conversation-3" }], error: null })
            .mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: [], error: null });
        await runWorkflowQueue();
        const sent = recorded().find(e => e.point === "sent")!;
        expect(sent.conversationId).toBe("conversation-3");
        expect(sent.durationMs).toBeGreaterThanOrEqual(4000);
        expect(sent.durationMs).toBeLessThan(60000);
    });
    it("measures from the customer's message, and not for a reply that waited for the owner", () => {
        const payload = { timestamp: "2026-12-06T10:00:00.000Z" } as unknown as NormalizedIncomingMessage;
        expect(replyLatency({ payload }, Date.parse("2026-12-06T10:00:07.500Z"))).toBe(7500);
        expect(replyLatency({ payload, knowledge_link_id: "link" }, Date.parse("2026-12-06T10:05:00Z"))).toBeUndefined();
        expect(replyLatency({ payload: { timestamp: "not a date" } as unknown as NormalizedIncomingMessage })).toBeUndefined();
    });
});
