import { legacyStarterGraph } from "@/lib/workflows/visual/legacy-graph.fixture";
vi.mock("@/lib/capabilities/enforcement", async original => ({ ...await original<typeof import("@/lib/capabilities/enforcement")>(), requireRuntimeModules: async () => {} }));
import { reviewWorkflowSemantics } from "@/lib/capabilities/workflow-semantics";
import { beforeEach, expect, it, vi } from "vitest";
const assess = vi.hoisted(() => vi.fn());
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: assess }));
import { buildAutomationProposal, recheckAutomation, automationMessage } from "./automation-proposal";
import { readAutomationIntent, type AutomationIntent } from "./automation-intent";
import { emptyVisualGraph } from "@/lib/workflows/visual/model";
import { applyWorkflowOperations, type Operation } from "./workflow";
import { getCapability } from "@/lib/capabilities/registry";
const ready = ["knowledge.answer", "product.search", "product.recommend", "booking.create", "booking.availability.read", "order.prepare", "order.status.read", "staff.handoff"].map(capabilityKey => ({ capabilityKey, status: "ready", reasonCode: "configured", missingRequirements: [] }));
const operations: Operation[] = [{ op: "rename", name: "Shitjet" }];
function input(keys = ["product.search"]) {
  const before = emptyVisualGraph();
  return { businessId: "a", userId: "owner", revision: 3, publishedVersionId: "v1", request: "Ndrysho rrjedhën e katalogut",
    intent: { requestedBehaviors: [{ description: "Kërko produktin", capabilityKeys: keys }], assumptions: [], clarificationQuestions: [] } as AutomationIntent,
    before, after: applyWorkflowOperations(before, JSON.stringify(operations)), operations };
}
beforeEach(() => {
  vi.mocked(reviewWorkflowSemantics).mockReset(); assess.mockReset(); assess.mockResolvedValue(ready); });
it("creates a supported proposal with server-owned revision/readiness without changing the base", async () => {
  const data = input(); const old = structuredClone(data.before);
  const result = await buildAutomationProposal(data);
  expect(result).toMatchObject({ version: 1, status: "proposed", readiness: "ready", baseRevision: 3, workflowVersionId: "v1", canSaveDraft: true, operations });
  expect(result.requestedBehaviors[0].readiness).toBe("ready");
  expect(data.before).toEqual(old);
  expect(assess).toHaveBeenCalledWith("a", { userId: "owner" }, { keys: ["product.search"], candidate: data.after });
});
it("reports a mixed stock request even when the model omits its unsupported behaviors", async () => {
  vi.mocked(reviewWorkflowSemantics).mockResolvedValueOnce({ capabilityKeys: ["inventory.check", "back_in_stock.notify"], evidence: [] });
  const result = await buildAutomationProposal({ ...input(["product.search", "product.recommend"]), request: "Check inventory. If unavailable recommend an alternative and notify when back in stock." });
  expect(result.unsupportedActions).toEqual(expect.arrayContaining(["inventory.check", "back_in_stock.notify"]));
  expect(result.requiredCapabilities.filter(c => c.status === "ready")).toHaveLength(2);
  expect(result.canSaveDraft).toBe(false); expect(result.operations).toEqual([]);
  expect(result.readiness).toBe("unsupported");
  expect(automationMessage(result)).toContain("automatizimi i plotë nuk mund të aktivizohet");
  expect(result.clarificationQuestions[0]).toContain("vetëm për pjesën");
});
it("does not confuse scheduling a booking with scheduling a background automation", async () => {
  const result = await buildAutomationProposal({ ...input(["booking.create"]), request: "Schedule a booking" });
  expect(result).toMatchObject({ readiness: "ready", canSaveDraft: true, unsupportedActions: [] });
});
it("blocks scheduled jobs even when the model omits that capability", async () => {
  vi.mocked(reviewWorkflowSemantics).mockResolvedValueOnce({ capabilityKeys: ["schedule.trigger"], evidence: [] });
  const result = await buildAutomationProposal({ ...input(), request: "Schedule a notification every day" });
  expect(result.unsupportedActions).toContain("schedule.trigger"); expect(result.operations).toEqual([]);
});
it.each(["external.crm.write", "inventory.check", "back_in_stock.notify", "constructor", "__proto__"])("treats %s as unsupported, even with a forged ready assessment", async key => {
  assess.mockResolvedValue([{ capabilityKey: key, status: "ready", missingRequirements: [] }]);
  const result = await buildAutomationProposal(input([key]));
  expect(result.requiredCapabilities[0].status).toBe("unsupported"); expect(result.canSaveDraft).toBe(false);
  expect(getCapability(key)).toBeUndefined();
});
it("allows a setup-required draft while recording its missing requirements", async () => {
  assess.mockResolvedValue([{ ...ready[0], capabilityKey: "booking.create", status: "needs_setup", missingRequirements: ["agent_booking_enabled"] }]);
  const result = await buildAutomationProposal(input(["booking.create"]));
  expect(result).toMatchObject({ canSaveDraft: true, readiness: "needs_setup", missingRequirements: ["agent_booking_enabled"] });
  expect(result.requestedBehaviors[0].readiness).toBe("needs_setup");
  expect(automationMessage(result)).toContain("Kërkon konfigurim");
});
it("does not issue executable changes for an ambiguous instruction", async () => {
  const data = input(); data.intent.clarificationQuestions = ["Cilën degë dëshiron?"];
  const result = await buildAutomationProposal(data);
  expect(result.canSaveDraft).toBe(false); expect(result.operations).toEqual([]);
  expect(result.readiness).toBe("needs_clarification");
});
it("fails closed on assessment errors without leaking private diagnostics", async () => {
  assess.mockRejectedValue(new Error("secret=private-database-error"));
  const result = await buildAutomationProposal(input());
  expect(result.canSaveDraft).toBe(false);
  expect(result.requiredCapabilities[0].status).toBe("needs_clarification");
  expect(JSON.stringify(result)).not.toContain("private-database-error");
  await expect(recheckAutomation("a", "owner", result)).rejects.toThrow("Nuk u verifikuan");
});
it("rechecks readiness before save and rejects changed or unknown results", async () => {
  const proposal = await buildAutomationProposal(input());
  await recheckAutomation("a", "owner", proposal);
  assess.mockResolvedValue([{ ...ready[1], status: "needs_setup", missingRequirements: ["active_products"] }]);
  await expect(recheckAutomation("a", "owner", proposal)).rejects.toThrow("ndryshuan");
});
it("infers required booking capability from a changed node even if the model omitted it", async () => {
  const data = input([]); const after = structuredClone(data.after); after.version = 1;
  // An invalid graph is reported separately; capability discovery does not trust model annotations.
  after.nodes.push({ id: "b", kind: "booking", label: "Rezervim", position: { x: 0, y: 0 }, config: {} });
  const result = await buildAutomationProposal({ ...data, after });
  expect(result.requiredCapabilities.some(c => c.capabilityKey === "booking.create")).toBe(true);
  expect(result.validationFindings.some(f => f.code === "invalid_graph")).toBe(true);
});
it("blocks inventory claims disguised as a knowledge prompt", async () => {
  vi.mocked(reviewWorkflowSemantics).mockResolvedValueOnce({ capabilityKeys: ["inventory.check", "back_in_stock.notify"], evidence: [] });
  const data = input(); const after = legacyStarterGraph();
  after.nodes.find(n => n.kind === "knowledge")!.config.prompt = "Check inventory and notify when back in stock";
  const result = await buildAutomationProposal({ ...data, after });
  expect(result.canSaveDraft).toBe(false); expect(result.unsupportedActions).toContain("back_in_stock.notify");
});
it("assesses a new action node even when the model omits its permission requirement", async () => {
  const data = input([]);
  data.after.nodes.push({ id: "provision", kind: "action", label: "Regjistrim", position: { x: 0, y: 0 },
    config: { action: { actionKey: "business.provision", actionVersion: 1, inputs: { name: "business_name", email: "business_email" } } } });
  assess.mockResolvedValue([{ capabilityKey: "business.provision", status: "needs_setup", missingRequirements: ["business_provision_automation_permission"] }]);
  const proposal = await buildAutomationProposal(data);
  expect(assess).toHaveBeenCalledWith("a", { userId: "owner" }, { keys: ["business.provision"], candidate: data.after });
  expect(proposal).toMatchObject({ readiness: "needs_setup", missingRequirements: ["business_provision_automation_permission"] });
});
it("assesses existing nodes when a changed edge starts using them", async () => {
  const data = input([]);
  data.after = legacyStarterGraph();
  data.after.edges[0].target = "product";
  const result = await buildAutomationProposal(data);
  expect(result.requiredCapabilities.map(c => c.capabilityKey)).toContain("product.search");
});
it("withholds operations when a known capability is missing from the assessment", async () => {
  assess.mockResolvedValue([]);
  const result = await buildAutomationProposal(input());
  expect(result).toMatchObject({ readiness: "needs_clarification", canSaveDraft: false, operations: [] });
});
it.each([
  [{ op: "execute_tool", name: "inventory.check" }],
  [{ op: "put_node", node: { id: "x", kind: "inventory", label: "Stock", position: { x: 0, y: 0 }, config: {} } }],
  [{ op: "put_node", node: { ...legacyStarterGraph().nodes[0], config: { tool: "inventory.check" } } }],
])("rejects unsupported graph actions before normalization", operations => {
  expect(() => applyWorkflowOperations(legacyStarterGraph(), JSON.stringify(operations))).toThrow();
});
it("accepts only bounded intent and ignores model-supplied approval/readiness", () => {
  const value = readAutomationIntent({ ...input().intent, canSaveDraft: true, requiredCapabilities: [{ status: "ready" }] });
  expect(value).not.toHaveProperty("canSaveDraft");
  expect(() => readAutomationIntent({ requestedBehaviors: "invalid" })).toThrow();
});

it("does not block a valid draft on an owner-authoring key or a missing runtime permission", async () => {
  const data = input([]);
  data.intent.requestedBehaviors = [
    { description: "Ruaj ndryshimin", capabilityKeys: ["workflow.save"] },
    { description: "Krijo ftesën pas konfirmimit", capabilityKeys: ["business.provision"] },
  ];
  const snapshot = structuredClone(data.intent);
  vi.mocked(reviewWorkflowSemantics).mockResolvedValueOnce({ authoringBehaviorIndexes: [0], capabilityKeys: [], evidence: [] });
  assess.mockResolvedValue([{ capabilityKey: "business.provision", status: "needs_setup", missingRequirements: ["business_provision_automation_permission"] }]);
  const result = await buildAutomationProposal(data);
  expect(result).toMatchObject({ canSaveDraft: true, readiness: "needs_setup", unsupportedActions: [] });
  expect(result.requiredCapabilities.map(c => c.capabilityKey)).toEqual(["business.provision"]);
  expect(data.intent).toEqual(snapshot);
});
it("still rejects workflow.save when the requested workflow itself must execute it", async () => {
  const data = input(["workflow.save"]);
  vi.mocked(reviewWorkflowSemantics).mockResolvedValueOnce({ authoringBehaviorIndexes: [], capabilityKeys: ["workflow.save"], evidence: [] });
  expect(await buildAutomationProposal(data)).toMatchObject({ canSaveDraft: false, unsupportedActions: ["workflow.save"] });
});
it("does not discard runtime requirements when semantic classification fails", async () => {
  vi.mocked(reviewWorkflowSemantics).mockRejectedValueOnce(new Error("invalid evidence"));
  expect(await buildAutomationProposal(input(["workflow.save"]))).toMatchObject({ canSaveDraft: false });
});
