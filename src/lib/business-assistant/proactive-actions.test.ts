import { describe, expect, it } from "vitest";
import { businessCapabilities } from "@/lib/registry/business-capabilities";
import { checkAction, previewHash, proactiveOperations, stageOf, type ActionInput, type RawAction } from "./proactive-actions";

const ID = "00000000-0000-4000-8000-00000000a001";
const input: ActionInput = { business: { name: "B", instructions: "" }, offered: proactiveOperations(),
  source: { kind: "finding", statement: "s", recommendation: null, evidence: [{ ref: "e1", quote: "q", conversationId: null }],
    records: [{ ref: "r1", id: ID, kind: "knowledge", title: "t", text: "x" }] } };
const raw = (extra: Partial<RawAction>): RawAction => ({ decision: "propose", operation: "knowledge.save", inputJson: JSON.stringify({ id: ID, is_active: true }),
  rationale: "arsye", basis: ["r1"], missing: null, ...extra });

describe("proactive operations", () => {
  it("offers only registry operations flagged proactive, with the registry's own fields", () => {
    const offered = proactiveOperations();
    expect(offered.map(o => o.key).sort()).toEqual(["conversation.pause", "knowledge.save", "product.edit", "service.save"]);
    for (const o of offered) expect(o.fields).toEqual((businessCapabilities as Record<string, { operation?: { fields: readonly string[] } }>)[o.key].operation?.fields);
    expect(offered.map(o => o.key)).not.toContain("product.delete");
  });
});

describe("checkAction", () => {
  it("accepts an offered operation on a known id with real basis refs", () =>
    expect(checkAction(raw({}), input)).toEqual({ status: "proposed", operation: "knowledge.save", input: { id: ID, is_active: true }, rationale: "arsye", basis: ["r1"] }));
  it.each([
    ["empty_rationale", raw({ rationale: "  " })],
    ["input_not_json", raw({ inputJson: "{id:" })],
    ["input_not_object", raw({ inputJson: "[1]" })],
    ["input_empty", raw({ inputJson: "{}" })],
    ["unknown_id", raw({ inputJson: JSON.stringify({ id: ID.replace("a001", "b001") }), operation: "conversation.pause" })],
    ["no_basis", raw({ basis: [] })],
  ])("refuses %s", (code, answer) => expect(checkAction(answer, input)).toEqual({ status: "invalid", code }));
  it("keeps the model's no-action answer, with what is missing", () =>
    expect(checkAction(raw({ decision: "insufficient_evidence", operation: null, inputJson: null, missing: " politika " }), input))
      .toEqual({ status: "insufficient_evidence", rationale: "arsye", missing: "politika" }));
});

describe("stages and preview hash", () => {
  it("separates proposed, approved, executed and verified", () => {
    expect(stageOf("proposed", "not_measured")).toBe("proposed");
    expect(stageOf("executing", "not_measured")).toBe("approved");
    expect(stageOf("executed", "pending")).toBe("executed");
    expect(stageOf("executed", "inconclusive")).toBe("executed");
    // Verified = measured with enough observation, whichever way it went.
    expect(stageOf("executed", "improved")).toBe("verified");
    expect(stageOf("executed", "no_change")).toBe("verified");
    expect(stageOf("uncertain", "execution_uncertain")).toBe("approved");
    expect(stageOf("rejected", "not_measured")).toBe("recommendation");
  });
  it("changes when anything the owner approves changes", () => {
    const base = previewHash("knowledge.save", { id: ID }, { before: 1 });
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(previewHash("knowledge.save", { id: ID }, { before: 1 })).toBe(base);
    expect(previewHash("knowledge.save", { id: ID }, { before: 2 })).not.toBe(base);
    expect(previewHash("service.save", { id: ID }, { before: 1 })).not.toBe(base);
  });
});
