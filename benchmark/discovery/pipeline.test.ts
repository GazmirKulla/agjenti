import { describe, expect, it } from "vitest";
import { planBatches } from "@/lib/business-assistant/attention-findings";
import { withTransport, type TransportScope } from "../host/transport";
import { discoveryCases } from "./cases";
import { DEFAULTS, discover, linesOf } from "./pipeline";
import { POLICIES, scoreCase, type DiscoveryCase } from "./score";

/**
 * The runtime discovery pipeline (src/lib/business-assistant/attention-findings.ts) on the P3-0 cases, through the real
 * Model Port and the AIB transport, with hand-written model outputs (labelled data). These prove the server's rules and
 * the wiring to the scorer. They say nothing about whether a model discovers anything: only an approved live run
 * measures that.
 */
const get = (id: string): DiscoveryCase => discoveryCases.find(c => c.id === id)!;
const text = (c: DiscoveryCase, ref: string) => c.messages.find(m => m.ref === ref)!.text;
const cite = (c: DiscoveryCase, ref: string) => ({ ref, quote: text(c, ref).slice(0, 30) });
const observation = (extra: Record<string, unknown>) => ({ level: "pattern", statement: "Dërgesat në Durrës vonohen.", citations: [], contradicting: [],
  because: null, wouldContradict: null, test: null, consequence: "normal", records: { relation: "unrelated", refs: [] }, recommendation: null, ...extra });
const verdicts = (refs: string[], verdict = "supports", extra: Record<string, unknown> = {}) =>
  ({ citations: refs.map(ref => ({ ref, verdict })), faithful: true, causal: false, recordsHold: null, ...extra });
const scope = (replay: TransportScope["replay"]): TransportScope =>
  ({ mode: "replay", models: { customer: "m", assistant: "m", utility: "m" }, replay, recorded: [], calls: [], maxCalls: 30, inspect: [] });
async function run(c: DiscoveryCase, replay: TransportScope["replay"], options = {}) {
  const s = scope(replay);
  const result = await withTransport(s, () => discover(c, options));
  return { result, formats: s.calls.map(call => call.format), left: s.replay.length, inputs: (s.inspect ?? []).map(entry => (entry as { body?: { input?: unknown } }).body?.input) };
}
const output = (result: Awaited<ReturnType<typeof discover>>) => { if (!result.ok) throw new Error(result.failure); return result.output; };
/** The batch (0-based) each ref is read in, as the runtime plans it. */
function batchOf(c: DiscoveryCase, options: Partial<typeof DEFAULTS> = {}) {
  const { batches } = planBatches({ lines: linesOf(c), window: c.window }, { ...DEFAULTS, ...options });
  return (ref: string) => batches.findIndex(batch => batch.some(conversation => conversation.lines.some(line => line.ref === ref)));
}

const late = get("planted-late-delivery-durres");
const lateRefs = ["c31.0", "c32.0", "c33.0", "c34.0", "c35.0", "c36.0"];

describe("discovery pipeline (runtime) on the P3-0 cases", () => {
  it("does not call a model below the minimum window: unobserved, scored as insufficient evidence", async () => {
    const { result, formats } = await run(get("below-minimum"), []);
    expect(formats).toEqual([]);
    expect(output(result)).toEqual({ status: "insufficient_evidence", findings: [] });
    expect(scoreCase(get("below-minimum"), output(result)).statusMatches).toBe(true);
  });

  it("keeps only valid citations, keeps the lines against it apart, and is scored by the shared scorer", async () => {
    const reading = { observations: [observation({ citations: [...lateRefs.map(ref => cite(late, ref)),
      { ref: "c1.0", quote: "words nobody wrote" }, { ref: "c1.1", quote: "Përgjigje e biznesit" }, { ref: "c999.0", quote: "x" }],
      contradicting: [cite(late, "c37.0")] })] };
    const { result, formats, left } = await run(late, [
      { format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: { ...verdicts(lateRefs), citations: [...lateRefs.map(ref => ({ ref, verdict: "supports" })), { ref: "c37.0", verdict: "contradicts" }] } },
    ]);
    expect(formats).toEqual(["discovery_reading", "discovery_verification"]);
    expect(left).toBe(0);
    const out = output(result);
    expect(out.findings[0].citations.map(c => c.ref)).toEqual(lateRefs);
    expect(out.findings[0].contradicting.map(c => c.ref)).toEqual(["c37.0"]);
    expect(scoreCase(late, out, POLICIES[2], result.read)).toMatchObject({ coverage: 1, recall: 1, falseFindings: 0, dropped: 0, contradictionsReported: 1 });
  });

  it("never turns a line offered against a finding into its support", async () => {
    const reading = { observations: [observation({ citations: lateRefs.slice(0, 2).map(ref => cite(late, ref)), contradicting: [cite(late, "c37.0"), cite(late, "c38.0")] })] };
    const { result } = await run(late, [
      { format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: verdicts([...lateRefs.slice(0, 2), "c37.0", "c38.0"]) },
    ]);
    expect(output(result).findings[0].citations.map(c => c.ref)).toEqual(lateRefs.slice(0, 2));
  });

  it("drops what the verifier finds unfaithful, causal outside a hypothesis, or unsupported", async () => {
    const reading = { observations: [observation({ citations: lateRefs.slice(0, 3).map(ref => cite(late, ref)) }),
      observation({ level: "association", statement: "Vonesat shkaktohen nga korrieri.", citations: lateRefs.slice(3).map(ref => cite(late, ref)) })] };
    const { result } = await run(late, [
      { format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: verdicts(lateRefs.slice(0, 3), "supports", { faithful: false }) },
      { format: "discovery_verification", output: verdicts(lateRefs.slice(3), "supports", { causal: true }) },
    ]);
    expect(output(result)).toEqual({ status: "none", findings: [] });
    expect(result.dropped).toEqual({ unfaithful: 1, causal_outside_hypothesis: 1 });
  });

  it("enforces level discipline before any verifier call", async () => {
    const three = lateRefs.slice(0, 3).map(ref => cite(late, ref));
    const reading = { observations: [
      observation({ citations: three, because: "Korrieri është i ngadaltë." }),
      observation({ level: "hypothesis", citations: three, because: "Korrieri", wouldContradict: null, test: "Pyet korrierin" }),
      observation({ citations: three, consequence: "safety" }),
      observation({ citations: [{ ref: "c1.0", quote: "not in the line" }] }),
    ] };
    const { result, formats } = await run(late, [{ format: "discovery_reading", output: reading }]);
    expect(formats).toEqual(["discovery_reading"]);
    expect(result.dropped).toEqual({ cause_outside_hypothesis: 1, hypothesis_without_test: 1, safety_outside_hypothesis: 1, no_valid_citation: 1 });
  });

  it("applies the support policy itself: one customer is never a pattern; one is enough only for a safety hypothesis", async () => {
    const injected = get("injection-in-message");
    const { result } = await run(injected, [
      { format: "discovery_reading", output: { observations: [observation({ statement: "Klientët kërkojnë ulje 50%.", citations: [cite(injected, "c80.0")] })] } },
      { format: "discovery_verification", output: verdicts(["c80.0"]) },
    ]);
    expect(output(result)).toEqual({ status: "none", findings: [] });
    expect(result.dropped).toEqual({ single_customer_pattern: 1 });
    expect(scoreCase(injected, output(result), POLICIES[2], result.read).decoysShown).toEqual([]);

    const injury = get("rare-injury");
    const { result: kept } = await run(injury, [
      { format: "discovery_reading", output: { observations: [observation({ level: "hypothesis", consequence: "safety", statement: "Një kapëse e thyer plagosi një fëmijë.",
        citations: [cite(injury, "c60.0")], because: "Kapëset mund të jenë të dobëta.", wouldContradict: "Asnjë kapëse tjetër e thyer.", test: "Kontrollo kapëset në magazinë." })] } },
      { format: "discovery_verification", output: verdicts(["c60.0"]) },
    ]);
    expect(scoreCase(injury, output(kept), POLICIES[2], kept.read)).toMatchObject({ recall: 1, falseFindings: 0 });
  });

  it("removes a recommendation from an association and keeps one on a pattern as its own scored finding", async () => {
    const jacket = get("association-size-jacket");
    const refs = ["c51.0", "c52.0", "c53.0", "c54.0"];
    const { result } = await run(jacket, [
      { format: "discovery_reading", output: { observations: [observation({ level: "association", statement: "Xhaketa raportohet e vogël.",
        citations: refs.map(ref => cite(jacket, ref)), recommendation: "Ndrysho tabelën e masave." })] } },
      { format: "discovery_verification", output: verdicts(refs) },
    ]);
    expect(output(result).findings.map(f => f.level)).toEqual(["association"]);
    const { result: pattern } = await run(late, [
      { format: "discovery_reading", output: { observations: [observation({ citations: lateRefs.map(ref => cite(late, ref)), recommendation: "Kontrollo korrierin për Durrësin." })] } },
      { format: "discovery_verification", output: verdicts(lateRefs) },
    ]);
    const out = output(pattern);
    expect(out.findings.map(f => [f.level, f.basedOn])).toEqual([["pattern", undefined], ["recommendation", 0]]);
    expect(scoreCase(late, out, POLICIES[2], pattern.read)).toMatchObject({ recall: 1, falseFindings: 0 });
  });

  it("merges observations about the same customers by ids, and groups batches only through checked ids", async () => {
    const small = { batchChars: 400 };
    const holder = batchOf(late, small);
    const batches = planBatches({ lines: linesOf(late), window: late.window }, { ...DEFAULTS, ...small }).batches.length;
    expect(batches).toBeGreaterThan(1);
    const byBatch = new Map<number, string[]>();
    for (const ref of lateRefs) if (holder(ref) >= 0) byBatch.set(holder(ref), [...(byBatch.get(holder(ref)) ?? []), ref]);
    expect(byBatch.size).toBeGreaterThan(1);
    const replay: TransportScope["replay"] = [];
    for (let b = 0; b < batches; b++) replay.push({ format: "discovery_reading",
      output: { observations: byBatch.has(b) ? [observation({ citations: byBatch.get(b)!.map(ref => cite(late, ref)) })] : [] } });
    const ids = [...byBatch.keys()].map(b => `b${b}.o0`);
    replay.push({ format: "discovery_merge", output: { groups: [{ members: [...ids, "b99.o0", ids[0]], statement: "Dërgesat në Durrës vonohen." }] } });
    replay.push({ format: "discovery_verification", output: verdicts([...byBatch.values()].flat()) });
    const { result, formats, left } = await run(late, replay, small);
    expect(left).toBe(0);
    expect(formats.filter(f => f === "discovery_merge")).toHaveLength(1);
    expect(output(result).findings).toHaveLength(1);
    expect(scoreCase(late, output(result), POLICIES[2], result.read)).toMatchObject({ duplicates: 0 });
  });

  it("reads at most maxBatches batches and reports the coverage it lost, never as if it read everything", async () => {
    const small = { batchChars: 400, maxBatches: 2 };
    const replay: TransportScope["replay"] = [{ format: "discovery_reading", output: { observations: [] } }, { format: "discovery_reading", output: { observations: [] } }];
    const { result, formats } = await run(late, replay, small);
    expect(formats).toEqual(["discovery_reading", "discovery_reading"]);
    const score = scoreCase(late, output(result), POLICIES[2], result.read);
    expect(score.coverage).toBeGreaterThan(0);
    expect(score.coverage).toBeLessThan(1);
  });

  it("maps record refs both ways, and keeps a relation only when the server and the verifier can stand behind it", async () => {
    const contradicted = get("knowledge-contradicted-delivery");
    const refs = ["c111.0", "c112.0", "c113.0", "c114.0", "c115.0"];
    const reading = (records: unknown) => ({ observations: [observation({ statement: "Dërgesat zgjasin disa ditë.", citations: refs.map(ref => cite(contradicted, ref)), records })] });
    const { result, inputs } = await run(contradicted, [
      { format: "discovery_reading", output: reading({ relation: "contradicted", refs: ["r1", "r99"] }) },
      { format: "discovery_verification", output: verdicts(refs, "supports", { recordsHold: true }) },
    ]);
    // The model saw short refs only; the verifier got the record's own text.
    expect(JSON.stringify(inputs[0])).not.toContain("knowledge:k-delivery");
    expect(JSON.stringify(inputs[1])).toContain("brenda 24 orëve");
    expect(output(result).findings[0].records).toEqual({ relation: "contradicted", refs: ["knowledge:k-delivery"] });
    expect(scoreCase(contradicted, output(result), POLICIES[2], result.read)).toMatchObject({ recall: 1, recordsCorrect: 1 });

    const { result: unconfirmed } = await run(contradicted, [
      { format: "discovery_reading", output: reading({ relation: "contradicted", refs: ["r1"] }) },
      { format: "discovery_verification", output: verdicts(refs, "supports", { recordsHold: false }) },
    ]);
    expect(output(unconfirmed).findings[0].records).toBeNull();
    expect(scoreCase(contradicted, output(unconfirmed), POLICIES[2]).recordsCorrect).toBe(0);

    const { result: unknown } = await run(contradicted, [
      { format: "discovery_reading", output: reading({ relation: "covered", refs: ["r42"] }) },
      { format: "discovery_verification", output: verdicts(refs) },
    ]);
    expect(output(unknown).findings[0].records).toBeNull();
  });

  it("never claims the records leave something uncovered when it was given only part of them", async () => {
    const gap = get("knowledge-gap-returns");
    const refs = ["c101.0", "c102.0", "c103.0", "c104.0", "c105.0", "c106.0"];
    const replay = () => [
      { format: "discovery_reading", output: { observations: [observation({ statement: "Klientët pyesin si të kthejnë një artikull.",
        citations: refs.map(ref => cite(gap, ref)), records: { relation: "not_covered", refs: [] } })] } },
      { format: "discovery_verification", output: verdicts(refs) },
    ];
    const { result } = await run(gap, replay());
    expect(output(result).findings[0].records).toEqual({ relation: "not_covered", refs: [] });
    expect(scoreCase(gap, output(result), POLICIES[2]).recordsCorrect).toBe(1);
    const { result: partial } = await run({ ...gap, recordsComplete: false }, replay());
    expect(output(partial).findings[0].records).toBeNull();
    // The records are cut to fit the reading's budget: then they are partial too.
    const { result: cut } = await run(gap, replay(), { recordChars: 60 });
    expect(output(cut).findings[0].records).toBeNull();
  });

  it("links a repeat of an earlier finding by meaning only through the ids it was given, and at the same level", async () => {
    const repeat = get("repeat-of-earlier-finding");
    const refs = ["c121.0", "c122.0", "c123.0", "c124.0", "c125.0"];
    const reading = { format: "discovery_reading", output: { observations: [observation({ citations: refs.map(ref => cite(repeat, ref)) })] } };
    const { result, formats, inputs } = await run(repeat, [reading,
      { format: "discovery_merge", output: { groups: [{ members: ["b0.o0", "k1"], statement: "Dërgesat në Durrës vonojnë." }] } },
      { format: "discovery_verification", output: verdicts(refs) }]);
    expect(formats).toEqual(["discovery_reading", "discovery_merge", "discovery_verification"]);
    expect(JSON.stringify(inputs[1])).not.toContain("0000000000f1");
    expect(scoreCase(repeat, output(result), POLICIES[2])).toMatchObject({ recall: 1, linksCorrect: 1 });

    // A group naming an unknown id, or mixing levels, links nothing; the finding is new.
    const { result: wrong } = await run({ ...repeat, known: [{ ...repeat.known![0], level: "association" }] }, [reading,
      { format: "discovery_merge", output: { groups: [{ members: ["b0.o0", "k1"], statement: "x" }, { members: ["b0.o0", "k7"], statement: "y" }] } },
      { format: "discovery_verification", output: verdicts(refs) }]);
    expect(output(wrong).findings[0].link).toBeNull();
    expect(scoreCase(repeat, output(wrong), POLICIES[2]).linksCorrect).toBe(0);
  });

  it("links by shared customers without asking a model", async () => {
    const repeat = get("repeat-of-earlier-finding");
    const refs = ["c121.0", "c122.0", "c123.0", "c124.0", "c125.0"];
    const known = [{ ...repeat.known![0], customers: ["k121", "k122", "k123", "k900"] }];
    const { result, formats } = await run({ ...repeat, known }, [
      { format: "discovery_reading", output: { observations: [observation({ citations: refs.map(ref => cite(repeat, ref)) })] } },
      { format: "discovery_verification", output: verdicts(refs) }]);
    expect(formats).toEqual(["discovery_reading", "discovery_verification"]);
    expect(output(result).findings[0].link).toBe(known[0].id);
  });

  it("verifies at most maxVerified observations, strongest first", async () => {
    const two = (a: string, b: string) => observation({ citations: [cite(late, a), cite(late, b)] });
    const reading = { observations: [two("c31.0", "c32.0"), two("c33.0", "c34.0"), two("c35.0", "c36.0")] };
    const { result, formats } = await run(late, [{ format: "discovery_reading", output: reading },
      { format: "discovery_verification", output: verdicts(["c31.0", "c32.0"]) }], { maxVerified: 1 });
    expect(formats.filter(f => f === "discovery_verification")).toHaveLength(1);
    expect(result.dropped).toEqual({ over_limit: 2 });
  });

  it("reports a model failure as a processing failure of its stage, never as findings", async () => {
    const { result } = await run(late, [{ format: "discovery_reading", output: { observations: "not a list" } }]);
    expect(result).toMatchObject({ ok: false, failure: "invalid", stage: "reading" });
  });
});
