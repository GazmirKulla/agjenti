import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ create: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/ai/openai", async () => { const sdk = await vi.importActual<typeof import("openai")>("openai");
  return { default: class { responses = { create: m.create }; }, APIConnectionTimeoutError: sdk.APIConnectionTimeoutError, APIUserAbortError: sdk.APIUserAbortError }; });
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: m.record }));
import { semanticConversationTitle } from "./semantic-title";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("OPENAI_API_KEY", "synthetic"); });
it.each([
  ["Mos e bëj falas; transporti është 300 lekë", "Transporti me pagesë"],
  ["Don't cancel it; change the delivery date", "Changing the delivery date"],
  ["¿Y si lo recogemos nosotros?", "Recogida del pedido"],
])("uses structured contextual titles, not the first message: %s", async (content, title) => {
  const messages = [{ role: "user", content: "Përshëndetje" }, { role: "assistant", content: "Si mund të ndihmoj?" }, { role: "user", content }];
  m.create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ title, message: 2, quote: content }) });
  expect(await semanticConversationTitle("business", messages)).toBe(title);
  expect(JSON.parse(m.create.mock.calls[0][0].input)).toEqual(messages);
  expect(m.record).not.toHaveBeenCalled(); // success is recorded by the writer only after storage
});
it.each([
  [{ title: "Invented topic", message: 0, quote: "not in conversation" }, "evidence:quote"],
  [{ title: "x".repeat(81), message: 0, quote: "Delivery" }, "title:length"],
  [{ title: "Topic", message: 1, quote: "Suggestion" }, "evidence:index"],
  [{ title: "Topic", message: 7, quote: "Delivery" }, "evidence:index"],
  [{ title: "Topic", message: 0, quote: "" }, "evidence:quote"],
  [{ title: "", message: 0, quote: "Delivery" }, "generation:shape"],
  [{ title: "Topic", message: "0", quote: "Delivery" }, "generation:shape"],
] as const)("rejects invalid or assistant-only evidence with its own reason: %j", async (value, reason) => {
  m.create.mockResolvedValue({ status: "completed", output_text: JSON.stringify(value) });
  expect(await semanticConversationTitle("business", [{ role: "user", content: "Delivery" }, { role: "assistant", content: "Suggestion" }], "conv")).toBeNull();
  expect(m.record).toHaveBeenCalledWith("assistant.conversation_title", "failed", { businessId: "business", ref: "conv", reason });
});
it("the evidence index is the position in the array sent (both roles), as the prompt states", async () => {
  const messages = [{ role: "user", content: "Përshëndetje" }, { role: "assistant", content: "Si mund të ndihmoj?" },
    { role: "user", content: "Dua të ndryshoj adresën e dërgesës" }, { role: "assistant", content: "Cila është adresa?" }];
  // The third turn's subject is in the second user message: position 2 in the array, not user-message 1.
  m.create.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify({ title: "Ndryshimi i adresës", message: 2, quote: "ndryshoj adresën" }) });
  expect(await semanticConversationTitle("business", messages)).toBe("Ndryshimi i adresës");
  m.create.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify({ title: "Ndryshimi i adresës", message: 1, quote: "ndryshoj adresën" }) });
  expect(await semanticConversationTitle("business", messages)).toBeNull();
  expect(m.record).toHaveBeenLastCalledWith("assistant.conversation_title", "failed", { businessId: "business", reason: "evidence:index" });
});
it("the prompt states the same index rule the validator applies", async () => {
  const { prompt } = await import("@/lib/ai/prompts/files");
  expect(prompt("asistenti/titulli-i-bisedes")).toContain("counting every message, both user and assistant");
});
it("tells a timeout, an unreadable answer and a provider failure apart", async () => {
  const { APIConnectionTimeoutError } = await import("openai");
  m.create.mockRejectedValueOnce(new APIConnectionTimeoutError());
  await semanticConversationTitle("business", [{ role: "user", content: "x" }]);
  expect(m.record).toHaveBeenLastCalledWith("assistant.conversation_title", "failed", { businessId: "business", reason: "generation:timeout" });
  m.create.mockResolvedValueOnce({ status: "completed", output_text: "{not json" });
  await semanticConversationTitle("business", [{ role: "user", content: "x" }]);
  expect(m.record).toHaveBeenLastCalledWith("assistant.conversation_title", "failed", { businessId: "business", reason: "generation:parse" });
  m.create.mockRejectedValueOnce(Object.assign(new Error("bad gateway"), { status: 502 }));
  await semanticConversationTitle("business", [{ role: "user", content: "x" }]);
  expect(m.record).toHaveBeenLastCalledWith("assistant.conversation_title", "failed", { businessId: "business", reason: "generation:unavailable" });
});
it("preserves the conversation when the model fails or no topic exists", async () => {
  m.create.mockRejectedValueOnce(Error("timeout"));
  expect(await semanticConversationTitle("business", [{ role: "user", content: "raw text" }])).toBeNull();
  m.create.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify({ title: null, message: 0, quote: "" }) });
  expect(await semanticConversationTitle("business", [{ role: "user", content: "hello" }])).toBeNull();
  expect(m.record).toHaveBeenLastCalledWith("assistant.conversation_title", "deferred", expect.anything());
});
it("records a cut-off answer as incomplete, not as invalid, and keeps no title", async () => {
  m.create.mockResolvedValue({ status: "incomplete", output_text: JSON.stringify({ title: "Delivery", message: 0, quote: "Delivery" }) });
  expect(await semanticConversationTitle("business", [{ role: "user", content: "Delivery" }])).toBeNull();
  expect(m.record).toHaveBeenCalledWith("assistant.conversation_title", "failed", { businessId: "business", reason: "generation:incomplete" });
});
