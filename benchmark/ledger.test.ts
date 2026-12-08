import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { estimateRequest, kindOf, LedgerRefused, readLedger, recordCall, reserveCall, totalsOf } from "./ledger";

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });
const setup = (lines: object[] = [], extra: Record<string, string> = {}) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "ledger-")), "ledger.jsonl");
  if (lines.length) writeFileSync(file, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  Object.assign(process.env, { AIB_LEDGER: file, AIB_EXPERIMENT: "E0", AIB_PHASE: "initial", AIB_PHASE_LIMIT_USD: "1", AIB_LEDGER_LIMIT_USD: "2", ...extra });
  return file;
};
const body = { input: "x".repeat(1000), max_output_tokens: 500 };
const row = (usd: number, phase = "initial") => ({ at: "t", experiment: "E1", phase, kind: "system", model: "gpt-5.6-luna", format: "f", ok: true, inputTokens: 0, cachedTokens: 0, outputTokens: 0, usd });

describe("research ledger", () => {
  it("does nothing without AIB_LEDGER", () => {
    delete process.env.AIB_LEDGER;
    expect(() => reserveCall("unpriced", body)).not.toThrow();
  });
  it("refuses a call without labels, without limits or without a price", () => {
    setup([], { AIB_EXPERIMENT: "" });
    expect(() => reserveCall("gpt-5.6-luna", body)).toThrow(LedgerRefused);
    setup([], { AIB_PHASE_LIMIT_USD: "" });
    expect(() => reserveCall("gpt-5.6-luna", body)).toThrow(/LIMIT/);
    setup();
    expect(() => reserveCall("no-such-model", body)).toThrow(/no price/);
  });
  it("refuses a call that could pass the phase cap or the cumulative cap", () => {
    setup([row(0.9999)]);
    expect(() => reserveCall("gpt-5.6-luna", body)).toThrow(/phase initial/);
    setup([row(1.9999, "earlier")], { AIB_PHASE_LIMIT_USD: "5" });
    expect(() => reserveCall("gpt-5.6-luna", body)).toThrow(/cumulative/);
    setup([row(0.1)]);
    expect(() => reserveCall("gpt-5.6-luna", body)).not.toThrow();
  });
  it("records every call, failed ones included, with its measured cost and kind", () => {
    const file = setup();
    recordCall({ model: "gpt-5.5", format: "aib_judgement", ok: true, inputTokens: 1000, cachedTokens: 0, outputTokens: 1000 });
    recordCall({ model: "gpt-5.6-luna", format: "attention_reading", ok: false, inputTokens: 0, cachedTokens: 0, outputTokens: 0 });
    const entries = readLedger(file);
    expect(entries.map(e => [e.kind, e.ok])).toEqual([["judge", true], ["system", false]]);
    expect(entries[0].usd).toBeCloseTo(0.035, 6);
    expect(totalsOf(entries).byExperiment.E0).toMatchObject({ calls: 2, failed: 1 });
  });
  it("estimates conservatively and classifies generation", () => {
    expect(estimateRequest("gpt-5.6-luna", body, { "gpt-5.6-luna": { input: 0.2, cachedInput: 0.02, output: 1.2 } })).toBeGreaterThan(0.0008);
    expect(kindOf("aib_variations")).toBe("generation");
  });
});
