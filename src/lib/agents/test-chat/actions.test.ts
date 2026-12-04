import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  setup: vi.fn(),
  record: vi.fn(),
  user: vi.fn(),
  access: vi.fn(),
  process: vi.fn(),
  send: vi.fn(),
  draft: vi.fn(),
}));
vi.mock("@/lib/agents/communication-configuration", () => ({ loadCommunicationDraft: mocks.draft }));
vi.mock("@/lib/tenant/access", () => ({
  getSessionUser: mocks.user,
  requireBusinessAccess: mocks.access,
}));
vi.mock("@/lib/conversations/process-conversation-message", () => ({
  processConversationMessage: mocks.process,
}));
vi.mock("@/lib/instagram/send", () => ({ sendInstagramText: mocks.send }));
vi.mock("@/lib/setup/status", () => ({ loadSetupStatus: mocks.setup }));
vi.mock("@/lib/setup/record-test", () => ({ recordSetupTest: mocks.record }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { executeAgentTestTurn } from "./execute-turn";
/** The turn as the authenticated test route runs it, for the signed-in user (the route checks the session). */
const simulateAgentTurn = (input: Parameters<typeof executeAgentTestTurn>[0], user = "user-a") => executeAgentTestTurn(input, user);
import { readTestSession, sealTestSession, MAX_TEST_TURNS } from "./session";
import { emptyState } from "@/lib/workflows/engine";
import { initialSnapshot, type Instance } from "@/lib/orchestration/contracts";
import { sealAttachment } from "./attachments";
import { configurationRead } from "@/lib/agents/configuration";
import { ReplyUnavailable } from "@/lib/orchestration/reading-failure";
const input = { slug: "zana", message: "Bluzë" };
/** The state the process leaves after the order step ran in test mode (simulated: nothing created or sent). */
function orderState(status: "simulated" | "failed" = "simulated", actionId = "action-1") {
  const instance = { id: "order-1", definitionId: "auto_order", versionId: "auto", stepId: "done", status: "completed", facts: {},
    results: { submit: { actionId, tool: "order.create", status, output: {} } } } as unknown as Instance;
  return { ...emptyState(), runtime: { ...initialSnapshot("business-a", "test-conversation", "test"), instances: { [instance.id]: instance } } };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.setup.mockResolvedValue({ available: true, signature: "config-a" });
  mocks.record.mockResolvedValue(true);
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(64));
  mocks.user.mockResolvedValue({ id: "user-a" });
  mocks.access.mockResolvedValue({
    admin: false,
    business: { id: "business-a", auto_reply: false },
  });
  mocks.process.mockResolvedValue({
    reply: "Përshëndetje",
    nextState: { ...emptyState(), step_key: "collect_size" },
    previousResponseId: "resp_1",
    workflowId: null,
    productName: null,
    workflowProgress: [],
    debug: { source: "ai", agentConfigured: true },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
describe("test chat action", () => {
  it("binds draft tests to the authenticated tenant and saved revision, never certifying the live agent", async () => {
    const preview = { businessId: "business-a", agentId: "draft-a", updatedAt: "revision-a", revision: 1 };
    mocks.draft.mockResolvedValue(preview);
    const first = await executeAgentTestTurn({ ...input, configurationDraft: "draft-a" }, "user-a");
    if ("error" in first) throw Error(first.error);
    expect(mocks.draft).toHaveBeenCalledWith("business-a", "draft-a");
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ mode: "test", configurationPreview: preview }));
    expect(first.setupTestPassed).toBe(false); expect(mocks.record).not.toHaveBeenCalled();
    mocks.process.mockClear();
    expect(await executeAgentTestTurn({ ...input, session: first.session }, "user-a")).toHaveProperty("error");
    mocks.draft.mockResolvedValue({ ...preview, updatedAt: "revision-b" });
    expect(await executeAgentTestTurn({ ...input, session: first.session, configurationDraft: "draft-a" }, "user-a")).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("does not read any draft before authenticating tenant access", async () => {
    mocks.access.mockResolvedValue(null);
    expect(await executeAgentTestTurn({ ...input, configurationDraft: "foreign" }, "user-a")).toHaveProperty("error");
    expect(mocks.draft).not.toHaveBeenCalled(); expect(mocks.process).not.toHaveBeenCalled();
  });
  it("counts raw frozen messages without creating extra coordinator turns or trusting a client count", async () => {
    const result=await executeAgentTestTurn({...input,message:'pse\nti psh\nmund ta kuptosh'},'user-a',3);
    if('error' in result)throw Error(result.error);
    expect(mocks.process).toHaveBeenCalledTimes(1);
    expect(result.turns).toBe(3);
    expect(readTestSession(result.session,'user-a','business-a').turns).toBe(3);
    mocks.process.mockClear();
    expect(await executeAgentTestTurn(input,'user-a',41)).toHaveProperty('error');
    expect(mocks.process).not.toHaveBeenCalled();
    const client=await simulateAgentTurn({...input,messageCount:20} as typeof input);
    expect(client).toMatchObject({turns:1});
  });
  it("does not return a candidate fact acknowledgement when sealing the new state fails", async () => {
    mocks.process.mockImplementationOnce(async () => {
      // Encryption exists at preflight but is unavailable at commit/seal time.
      vi.stubEnv("TOKEN_ENCRYPTION_KEY", "");
      return { reply: "Faleminderit për deklarimet.", nextState: emptyState(), debug: { source: "rules" } };
    });
    const result = await simulateAgentTurn(input);
    expect(result).toHaveProperty("error");
    expect(result).not.toHaveProperty("reply");
    expect(result).not.toHaveProperty("session");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("C1: derives provenance only from authorized runtime events, ignoring supplied IDs/hashes", async () => {
    const turn = await mocks.process();
    mocks.process.mockImplementationOnce(async params => {
      params.onTrace({ stage: "context", label: "Customer agent configuration loaded", data: { agentConfiguration: configurationRead({ id: "real-active", name: "Actual", instructions: "Private", is_active: true }) } });
      params.onTrace({ stage: "ai", label: "AI request sent", data: { request: { instructions: "Private" } } });
      params.onTrace({ stage: "workflow", label: "Visual workflow executed", data: { versionId: "pinned-A", workflowSource: "pinned" } });
      return turn;
    });
    const result = await simulateAgentTurn({ ...input, agentId: "foreign", instructionHash: "forged" } as typeof input);
    expect(result).toMatchObject({ configuration: { agents: [{ agentId: "real-active", generationRequested: true }], workflow: { versionId: "pinned-A", mode: "pinned" }, behaviorVerified: false } });
    expect(JSON.stringify(result)).not.toContain("Private");
    expect(mocks.process.mock.calls.at(-1)?.[0]).not.toHaveProperty("agentId");
  });
  it("uses owned attachments as test context and carries them in checkpoints without collecting their text as profile fields", async () => {
    const attachment = sealAttachment({name:"photo.png",kind:"image",text:"A blue shirt"},"user-a","business-a");
    const first=await simulateAgentTurn({...input,message:"",attachments:[attachment.token]});
    if ("error" in first) throw Error(first.error);
    expect(mocks.process).toHaveBeenLastCalledWith(expect.objectContaining({hasPhoto:true,attachmentContext:expect.stringContaining("A blue shirt")}));
    expect(readTestSession(first.session,"user-a","business-a").attachments?.[0].text).toBe("A blue shirt");
    await simulateAgentTurn({...input,message:"Po ngjyra?",session:first.session});
    expect(mocks.process).toHaveBeenLastCalledWith(expect.objectContaining({hasPhoto:false,attachmentContext:expect.stringContaining("A blue shirt")}));
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("rejects attachments from another tenant before processing a turn",async()=>{
    const attachment=sealAttachment({name:"private.txt",kind:"document",text:"private"},"user-a","other-business");
    expect(await simulateAgentTurn({...input,attachments:[attachment.token]})).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("runs a turn with server-authorized business and no Meta sends", async () => {
    const result = await simulateAgentTurn(input);
    expect(result).toMatchObject({
      reply: "Përshëndetje",
      turns: 1,
      autoReplyEnabled: false,
    });
    expect(mocks.process).toHaveBeenCalledWith(
      expect.objectContaining({
        businessId: "business-a",
        previousResponseId: null,
      }),
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("continues from sealed state and previous model response", async () => {
    const first = await simulateAgentTurn(input);
    if ("error" in first) throw Error(first.error);
    await simulateAgentTurn({ ...input, message: "M", session: first.session });
    expect(mocks.process).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: first.nextState,
        previousResponseId: "resp_1",
      }),
    );
  });
  it("rejects a user without access to the business before any model call", async () => {
    mocks.access.mockResolvedValue(null);
    expect(await simulateAgentTurn(input, "user-b")).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("allows platform administrators through the same access check", async () => {
    mocks.access.mockResolvedValue({
      admin: true,
      business: { id: "business-a", auto_reply: true },
    });
    expect(await simulateAgentTurn(input)).toHaveProperty("reply");
  });
  it("rejects session replay in another tenant or by another user", async () => {
    const result = await simulateAgentTurn(input);
    if ("error" in result) throw Error(result.error);
    mocks.process.mockClear();
    mocks.access.mockResolvedValue({ business: { id: "business-b" } });
    expect(
      await simulateAgentTurn({ ...input, session: result.session }),
    ).toHaveProperty("error");
    mocks.access.mockResolvedValue({ business: { id: "business-a" } });
    expect(
      await simulateAgentTurn({ ...input, session: result.session }, "user-b"),
    ).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("rejects tampered and expired sessions", async () => {
    const first = await simulateAgentTurn(input);
    if ("error" in first) throw Error(first.error);
    mocks.process.mockClear();
    expect(
      await simulateAgentTurn({
        ...input,
        session: first.session.replace(/^v1/, "v0"),
      }),
    ).toHaveProperty("error");
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 3600001);
    expect(
      await simulateAgentTurn({ ...input, session: first.session }),
    ).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
  });
  it("reset starts without previous state/response context", async () => {
    await simulateAgentTurn(input);
    await simulateAgentTurn({ ...input, session: null });
    expect(mocks.process).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: emptyState(),
        previousResponseId: null,
      }),
    );
  });
  it("validates text and photo-only turns", async () => {
    expect(await simulateAgentTurn({ ...input, message: " " })).toHaveProperty(
      "error",
    );
    expect(
      await simulateAgentTurn({ ...input, message: "x".repeat(2001) }),
    ).toHaveProperty("error");
    expect(mocks.process).not.toHaveBeenCalled();
    expect(
      await simulateAgentTurn({ ...input, message: "", hasMedia: true }),
    ).toHaveProperty("reply");
    expect(mocks.process).toHaveBeenCalledWith(
      expect.objectContaining({ hasPhoto: true }),
    );
  });
  it("bounds session length and handles processing errors", async () => {
    const s = readTestSession(null, "user-a", "business-a");
    const token = sealTestSession(
      { ...s, turns: MAX_TEST_TURNS - 1 },
      s.state,
      null,
    );
    expect(
      await simulateAgentTurn({ ...input, session: token }),
    ).toHaveProperty("error");
    mocks.process.mockRejectedValue(
      Error("internal credentials must not leak"),
    );
    expect(await simulateAgentTurn(input)).toEqual({
      error:
        "Prova nuk u përfundua. Kontrollo konfigurimin e agjentit dhe provo përsëri.",
    });
  });
});

it("records a test order the process completed (simulated), never inbox or CRM data", async () => {
  const first = await simulateAgentTurn(input);
  if ("error" in first) throw Error(first.error);
  mocks.process.mockResolvedValue({
    reply: "Gati",
    nextState: orderState(),
    previousResponseId: "resp_2",
    workflowId: "workflow-a",
    debug: { source: "ai", agentConfigured: true },
  });
  const result = await simulateAgentTurn({ ...input, session: first.session });
  expect(result).toHaveProperty("setupTestPassed", true);
  expect(mocks.record).toHaveBeenCalledWith("business-a", "config-a");
  expect(mocks.send).not.toHaveBeenCalled();
});
it("requires a fresh test after configuration changes", async () => {
  const first = await simulateAgentTurn(input);
  if ("error" in first) throw Error(first.error);
  mocks.setup.mockResolvedValue({ available: true, signature: "changed" });
  const second = await simulateAgentTurn({ ...input, session: first.session });
  if ("error" in second) throw Error(second.error);
  expect(second.setupNotice).toBeTruthy();
  expect(
    readTestSession(second.session, "user-a", "business-a").setupSignature,
  ).toBeNull();
  expect(mocks.record).not.toHaveBeenCalled();
});
it("still certifies when the final turn is fallback after an earlier AI reply", async () => {
  const first = await simulateAgentTurn(input);
  if ("error" in first) throw Error(first.error);
  mocks.process.mockResolvedValue({
    reply: "Fallback",
    nextState: orderState(),
    previousResponseId: null,
    workflowId: "wf",
    debug: { source: "fallback", agentConfigured: true },
  });
  const result = await simulateAgentTurn({ ...input, session: first.session });
  expect(result).toHaveProperty("setupTestPassed", true);
  expect(mocks.record).toHaveBeenCalledWith("business-a", "config-a");
});
it("does not certify an order step that failed, or count an order from an earlier turn again", async () => {
  const first = await simulateAgentTurn(input);
  if ("error" in first) throw Error(first.error);
  mocks.process.mockResolvedValue({ reply: "Nuk u krye", nextState: orderState("failed"), previousResponseId: null, workflowId: null, debug: { source: "ai", agentConfigured: true } });
  expect(await simulateAgentTurn({ ...input, session: first.session })).toHaveProperty("setupTestPassed", false);
  // The order was completed before this turn: the session already carries it.
  const done = sealTestSession(readTestSession(first.session, "user-a", "business-a"), orderState(), null, 1);
  mocks.process.mockResolvedValue({ reply: "Faleminderit", nextState: orderState(), previousResponseId: null, workflowId: null, debug: { source: "ai", agentConfigured: true } });
  expect(await simulateAgentTurn({ ...input, session: done })).toHaveProperty("setupTestPassed", false);
  expect(mocks.record).not.toHaveBeenCalled();
});
it("never certifies a session with only fallback replies or incomplete customer details", async () => {
  mocks.process.mockResolvedValue({
    reply: "Fallback",
    nextState: orderState(),
    previousResponseId: null,
    workflowId: "wf",
    debug: { source: "fallback", agentConfigured: true },
  });
  expect(await simulateAgentTurn(input)).toHaveProperty(
    "setupTestPassed",
    false,
  );
  expect(mocks.record).not.toHaveBeenCalled();
});
it("certifies a catalog-only business after a grounded AI document reply", async () => {
  mocks.setup.mockResolvedValue({
    available: true,
    signature: "config-a",
    productCount: 0,
    catalogCount: 1,
  });
  mocks.process.mockResolvedValue({
    reply: "Katalogu: https://agjenti.app/api/catalogs/share/opaque",
    nextState: emptyState(),
    previousResponseId: null,
    workflowId: null,
    debug: {
      source: "ai",
      agentConfigured: true,
      retrievedCatalogIds: ["doc"],
    },
  });
  expect(await simulateAgentTurn(input)).toHaveProperty(
    "setupTestPassed",
    true,
  );
  expect(mocks.record).toHaveBeenCalledWith("business-a", "config-a");
  expect(mocks.send).not.toHaveBeenCalled();
});
it("certifies a knowledge-only business after an AI reply using active knowledge, without an order", async () => {
  mocks.setup.mockResolvedValue({ available: true, signature: "config-a", productCount: 0, knowledgeCount: 2 });
  mocks.process.mockResolvedValue({ reply: "We deliver in two days.", nextState: emptyState(), previousResponseId: null, workflowId: null, debug: { source: "ai", agentConfigured: true, knowledgeCount: 2 } });
  expect(await simulateAgentTurn(input)).toHaveProperty("setupTestPassed", true);
  expect(mocks.record).toHaveBeenCalledWith("business-a", "config-a");
  mocks.record.mockClear();
  mocks.process.mockResolvedValue({ reply: "No business context.", nextState: emptyState(), previousResponseId: null, workflowId: null, debug: { source: "ai", agentConfigured: true, knowledgeCount: 0 } });
  expect(await simulateAgentTurn(input)).toHaveProperty("setupTestPassed", false);
  expect(mocks.record).not.toHaveBeenCalled();
});
it("does not certify catalog clarification or document-only test for a product business", async () => {
  mocks.setup.mockResolvedValue({
    available: true,
    signature: "config-a",
    productCount: 0,
    catalogCount: 1,
  });
  mocks.process.mockResolvedValue({
    reply: "Në cilin shtet?",
    nextState: emptyState(),
    previousResponseId: null,
    workflowId: null,
    debug: {
      source: "fallback",
      agentConfigured: true,
      retrievedCatalogIds: [],
    },
  });
  expect(await simulateAgentTurn(input)).toHaveProperty(
    "setupTestPassed",
    false,
  );
  mocks.setup.mockResolvedValue({
    available: true,
    signature: "config-a",
    productCount: 1,
    catalogCount: 1,
  });
  mocks.process.mockResolvedValue({
    reply: "Katalogu",
    nextState: emptyState(),
    previousResponseId: null,
    workflowId: null,
    debug: {
      source: "ai",
      agentConfigured: true,
      retrievedCatalogIds: ["doc"],
    },
  });
  expect(await simulateAgentTurn(input)).toHaveProperty(
    "setupTestPassed",
    false,
  );
  expect(mocks.record).not.toHaveBeenCalled();
});

it("captures actual trace events in the same result only for a platform administrator", async () => {
  const base = await simulateAgentTurn(input);
  if ("error" in base) throw Error(base.error);
  const execute = async (params: { onTrace: import("@/lib/conversations/trace").TraceObserver }) => {
    params.onTrace({ stage: "workflow", label: "Visual workflow executed", data: { versionId: "actual-version", api_key: "private" } });
    return base;
  };
  mocks.process.mockImplementation(execute);
  const memberResult = await simulateAgentTurn(input);
  expect(memberResult).not.toHaveProperty("labObservation");
  mocks.access.mockResolvedValue({ admin: true, business: { id: "business-a", auto_reply: false } });
  const adminResult = await simulateAgentTurn(input);
  expect(adminResult).toMatchObject({ labObservation: { trace: [{ label: "Visual workflow executed", data: { versionId: "actual-version", api_key: "[REDACTED]" } }] } });
  expect(mocks.process.mock.calls.at(-1)?.[0].mode).toBe("test");
});

it("retains sanitized failed-turn evidence for admins without a new checkpoint", async () => {
  mocks.access.mockResolvedValue({ admin: true, business: { id: "business-a", auto_reply: false } });
  mocks.process.mockImplementation(async ({ onTrace }) => {
    onTrace({ stage: "ai", label: "Request failed", status: "error", data: { api_key: "private" } });
    throw Error("failure");
  });
  const result = await simulateAgentTurn(input);
  expect(result).toHaveProperty("error");
  expect(result).not.toHaveProperty("session");
  expect(result).toMatchObject({ labObservation: { trace: [
    { status: "error", data: { api_key: "[REDACTED]" } },
    { label: "Process turn failed", status: "error", data: { code: "turn_failed" } },
  ] } });
});

it("records a safe compose failure code without leaking unknown throw text", async () => {
  mocks.access.mockResolvedValue({ admin: true, business: { id: "business-a", auto_reply: false } });
  mocks.process.mockRejectedValue(new ReplyUnavailable("invalid_reply_targets", "prompts"));
  const composed = await simulateAgentTurn(input);
  expect(composed).toMatchObject({
    error: "Prova nuk u përfundua. Kontrollo konfigurimin e agjentit dhe provo përsëri.",
    labObservation: { trace: [{ label: "Process turn failed", data: { code: "invalid_reply_targets" } }] },
  });
  mocks.process.mockRejectedValue(new Error("secret internal dump"));
  const hidden = await simulateAgentTurn(input);
  expect(hidden).toMatchObject({ labObservation: { trace: [{ data: { code: "turn_failed" } }] } });
  expect(JSON.stringify(hidden)).not.toContain("secret internal dump");
});
