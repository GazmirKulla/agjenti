import { describe, expect, it } from "vitest";
import { ACTION_FORMAT, draftAction } from "@/lib/business-assistant/proactive-actions";
import { checkReflection } from "@/lib/business-assistant/reflection";
import { withTransport, type TransportScope } from "../host/transport";
import { askCases, reflectionCases } from "./phase6-cases";
import { servedOf } from "./phase6.aib";

/** The E6 harness before any paid call: every accepted answer is reachable through the real server checks (replayed). */
const answerFor = (accept: string) => {
  const base = { rationale: "Arsye.", basis: ["e1"], missing: null as string | null, operation: null as string | null, inputJson: null as string | null, ask: null as unknown };
  if (accept.startsWith("proposed:")) {
    const op = accept.slice(9);
    const input = op === "conversation.pause" ? { id: "00000000-0000-4000-8000-00000000c001" } : { id: "00000000-0000-4000-8000-00000000a001", is_active: true };
    return { ...base, decision: "propose", operation: op, inputJson: JSON.stringify(input), basis: op === "knowledge.save" ? ["e1", "r1"] : ["e1"] };
  }
  if (accept === "ask:new") return { ...base, decision: "insufficient_evidence", missing: "x", ask: { request: null, question: "Sa ditë?" } };
  if (accept.startsWith("ask:reuse:")) return { ...base, decision: "insufficient_evidence", missing: "x", ask: { request: accept.slice(10), question: null } };
  return { ...base, decision: accept, missing: "x" };
};

describe("E6 cases", () => {
  it.each(askCases)("$id: its first accepted answer is served as expected", async c => {
    const scope: TransportScope = { mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay: [{ format: ACTION_FORMAT, output: answerFor(c.accept[0]) }], recorded: [], calls: [], maxCalls: 1 };
    const run = await withTransport(scope, () => draftAction(c.input));
    expect(servedOf(c, run)).toBe(c.accept[0]);
  });
  it.each(reflectionCases)("$id: builds facts the reflection can cite", c => {
    expect(c.input.experience.facts.length + c.input.consolidation.items.length).toBeGreaterThan(0);
    expect(checkReflection({ notes: [{ kind: "observation", statement: "s", evidence: ["zz"], uncertainty: null, operation: null, inputJson: null }] }, c.input).dropped[0].code).toBe("unknown_ref");
  });
});
