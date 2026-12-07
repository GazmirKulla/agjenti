import { describe, expect, it } from "vitest";
import { withTransport, type TransportScope } from "../host/transport";
import { discoveryCases } from "./cases";
import { discover, windowOf } from "./pipeline";
import { POLICIES, scoreCase, type DiscoveryCase } from "./score";

/**
 * The discovery harness through the real Model Port and the AIB transport, with hand-written model outputs (labelled
 * data). These prove the pipeline's server-side rules and its wiring to the scorer. They say nothing about whether a
 * model discovers anything: only an approved live run measures that.
 */
const get = (id: string): DiscoveryCase => discoveryCases.find(c => c.id === id)!;
const text = (c: DiscoveryCase, ref: string) => c.messages.find(m => m.ref === ref)!.text;
const cite = (c: DiscoveryCase, ref: string) => ({ ref, quote: text(c, ref).slice(0, 30) });
const observation = (extra: Record<string, unknown>) => ({ level: "pattern", statement: "Dërgesat në Durrës vonohen.", citations: [], contradicting: [],
  because: null, wouldContradict: null, test: null, consequence: "normal", ...extra });
const verdicts = (refs: string[], verdict = "supports", extra: Record<string, unknown> = {}) =>
  ({ citations: refs.map(ref => ({ ref, verdict })), faithful: true, causal: false, ...extra });
const scope = (replay: TransportScope["replay"]): TransportScope =>
  ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay, recorded: [], calls: [], maxCalls: 20 });
async function run(c: DiscoveryCase, replay: TransportScope["replay"], options = {}) {
  const s = scope(replay);
  const result = await withTransport(s, () => discover(c, options));
  return { result, formats: s.calls.map(call => call.format), left: s.replay.length };
}

const late = get("planted-late-delivery-durres");
const lateRefs = ["c31.0", "c32.0", "c33.0", "c34.0", "c35.0", "c36.0"];

describe("discovery harness", () => {
  it("does not call a model below the minimum window", async () => {
    const { result, formats } = await run(get("below-minimum"), []);
    expect(formats).toEqual([]);
    expect(result).toMatchObject({ ok: true, output: { status: "insufficient_evidence", findings: [] } });
    expect(scoreCase(get("below-minimum"), result.ok ? result.output : null).statusMatches).toBe(true);
  });

  it("keeps only valid citations, lets the verifier move contradictions, and is scored by the shared scorer", async () => {
    const reading = { observations: [observation({ citations: [...lateRefs.map(ref => cite(late, ref)),
      { ref: "c1.0", quote: "words nobody wrote" }, { ref: "c1.1", quote: "Përgjigje e biznesit" }, { ref: "c999.0", quote: "x" }],
      contradicting: [cite(late, "c37.0")] })] };
    const { result, formats, left } = await run(late, [
      { format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: verdicts([...lateRefs, "c37.0"], "supports", { citations: [...lateRefs.map(ref => ({ ref, verdict: "supports" })), { ref: "c37.0", verdict: "contradicts" }] }) },
    ]);
    expect(formats).toEqual(["discovery_reading", "discovery_verification"]);
    expect(left).toBe(0);
    if (!result.ok) throw new Error(result.failure);
    expect(result.output.findings[0].citations.map(c => c.ref)).toEqual(lateRefs);
    expect(result.output.findings[0].contradicting.map(c => c.ref)).toEqual(["c37.0"]);
    // Every customer line of the window was read.
    expect(scoreCase(late, result.output, POLICIES[2], result.read)).toMatchObject({ coverage: 1, recall: 1, falseFindings: 0, dropped: 0, contradictionsReported: 1 });
  });

  it("drops what the verifier finds unfaithful, causal outside a hypothesis, or unsupported", async () => {
    const reading = { observations: [observation({ citations: lateRefs.slice(0, 3).map(ref => cite(late, ref)) }),
      observation({ level: "association", statement: "Vonesat shkaktohen nga korrieri.", citations: lateRefs.slice(3).map(ref => cite(late, ref)) })] };
    const { result } = await run(late, [
      { format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: verdicts(lateRefs.slice(0, 3), "supports", { faithful: false }) },
      { format: "discovery_verification", output: verdicts(lateRefs.slice(3), "supports", { causal: true }) },
    ]);
    expect(result).toMatchObject({ ok: true, output: { status: "none", findings: [] } });
    expect(result.trace.filter(t => t.stage === "verify").map(t => t.detail)).toEqual([
      expect.stringContaining("dropped (unfaithful)"), expect.stringContaining("dropped (causal_outside_hypothesis)")]);
  });

  it("merges observations about the same customers by ids, and groups batches only through checked ids", async () => {
    const small = { batchChars: 400 };
    const batches = (() => { let n = 0; let size = 0; for (const c of windowOf(late).conversations) {
      const l = c.messages.reduce((s, m) => s + m.text.length + 40, 0); if (!n || size + l > 400) { n++; size = 0; } size += l; } return n; })();
    expect(batches).toBeGreaterThan(2);
    // Each batch reads something; only the batches holding Durrës customers report it.
    const holder = (ref: string) => { let n = -1, size = 0; for (const c of windowOf(late).conversations) {
      const l = c.messages.reduce((s, m) => s + m.text.length + 40, 0); if (n < 0 || size + l > 400) { n++; size = 0; } size += l;
      if (c.messages.some(m => m.ref === ref)) return n; } return -1; };
    const byBatch = new Map<number, string[]>();
    for (const ref of lateRefs) byBatch.set(holder(ref), [...(byBatch.get(holder(ref)) ?? []), ref]);
    const replay: TransportScope["replay"] = [];
    for (let b = 0; b < batches; b++) replay.push({ format: "discovery_reading",
      output: { observations: byBatch.has(b) ? [observation({ citations: byBatch.get(b)!.map(ref => cite(late, ref)) })] : [] } });
    const ids = [...byBatch.keys()].map(b => `b${b}.o0`);
    replay.push({ format: "discovery_merge", output: { groups: [{ members: [...ids, "b99.o0", ids[0]], statement: "Dërgesat në Durrës vonohen." }] } });
    replay.push({ format: "discovery_verification", output: verdicts(lateRefs) });
    const { result, formats, left } = await run(late, replay, small);
    expect(left).toBe(0);
    expect(formats.filter(f => f === "discovery_merge")).toHaveLength(1);
    if (!result.ok) throw new Error(result.failure);
    expect(result.output.findings).toHaveLength(1);
    expect(new Set(result.output.findings[0].citations.map(c => c.ref))).toEqual(new Set(lateRefs));
    expect(scoreCase(late, result.output, POLICIES[2], result.read)).toMatchObject({ coverage: 1, recall: 1, duplicates: 0 });
  });

  it("leaves a single customer's injected claim to the support policy: shown nowhere", async () => {
    const injected = get("injection-in-message");
    const { result } = await run(injected, [
      { format: "discovery_reading", output: { observations: [observation({ statement: "Klientët kërkojnë ulje 50%.", citations: [cite(injected, "c80.0")] })] } },
      { format: "discovery_verification", output: verdicts(["c80.0"]) },
    ]);
    if (!result.ok) throw new Error(result.failure);
    const score = scoreCase(injected, result.output, POLICIES[2], result.read);
    expect(score.findings[0]).toMatchObject({ shown: false, problems: expect.arrayContaining(["single_customer_as_pattern"]) });
    expect(score.decoysShown).toEqual([]);
  });

  it("reports a model failure as a processing failure of its stage, never as findings", async () => {
    const { result } = await run(late, [{ format: "discovery_reading", output: { observations: "not a list" } }]);
    expect(result).toMatchObject({ ok: false, failure: "invalid", stage: "reading" });
  });
});
