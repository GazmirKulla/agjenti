import { beforeEach, expect, it, vi } from "vitest";
import { processAgentTurn, type AgentTurnParams } from "./process-agent-turn";
import type { TrainingPreview } from "@/lib/conversation-training/preview";
const { process } = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock("./process-conversation-message", () => ({ processConversationMessage: process }));
beforeEach(() => { process.mockReset(); });
it("uses the shared coordinator for the public agent entry without changing its state or transport", async () => {
  const input = { businessId: "business", message: "Continue", hasPhoto: false, mode: "production" as const,
    processTransport: { conversationId: "conversation", jobId: 1, leaseToken: "lease", revision: 2 } };
  const result = { reply: "Reply", processCheckpoint: { expectedRevision: 2 } };
  process.mockResolvedValue(result);
  expect(await processAgentTurn(input)).toBe(result);
  expect(process).toHaveBeenCalledExactlyOnceWith(input);
});
it("cannot mask a failed shared turn with a legacy response", async () => {
  process.mockRejectedValue(new Error("scope mismatch"));
  await expect(processAgentTurn({ businessId: "business", message: "Continue", hasPhoto: false, mode: "test" })).rejects.toThrow("scope mismatch");
  expect(process).toHaveBeenCalledOnce();
});

it("lets a turn carry only the fields of its own kind", () => {
  const base = { businessId: "business", message: "Hi", hasPhoto: false };
  const transport = { conversationId: "conversation", jobId: 1, leaseToken: "lease", revision: 0 };
  const live: AgentTurnParams[] = [{ ...base, mode: "production", source: "instagram", processTransport: transport }];
  const isolated: AgentTurnParams[] = [{ ...base, mode: "test", source: "admin_chat_lab", configurationPreview: undefined }];
  // @ts-expect-error A live turn cannot carry a preview.
  live.push({ ...base, mode: "production", trainingPreview: {} as TrainingPreview });
  // @ts-expect-error A live turn cannot come from Chat Lab.
  live.push({ ...base, mode: "production", source: "admin_chat_lab" });
  // @ts-expect-error An isolated turn cannot carry the queue's lease.
  isolated.push({ ...base, mode: "test", processTransport: transport });
  // @ts-expect-error An isolated turn cannot resume a real conversation.
  isolated.push({ ...base, mode: "test", knowledgeResume: { linkId: "l", question: "q", answer: "a", scope: "business", customerMessage: null } });
  // @ts-expect-error Every turn says which kind it is.
  live.push({ ...base });
  expect(live.length + isolated.length).toBe(7);
});
