import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { loadDataset } from "@/lib/benchmark/dataset";
import { scenarioHash } from "@/lib/benchmark/scenario";
import { buildScorecard } from "@/lib/benchmark/scorecard";
import type { RunResult } from "@/lib/benchmark/run";
import type { ScenarioAttempt } from "@/lib/benchmark/observation";

const m = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), listRuns: vi.fn(), loadRun: vi.fn(), listReviews: vi.fn(), listRunRequests: vi.fn(), listFailureCases: vi.fn(), listScenarioOutcomes: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: m.session, isPlatformAdmin: m.admin }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirected"); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ requestRunAction: vi.fn(), approveRunAction: vi.fn(), cancelRunAction: vi.fn(), reviewAction: vi.fn(), registerFailureAction: vi.fn(), failureDecisionAction: vi.fn() }));
vi.mock("@/lib/benchmark/store", async original => ({ ...(await original<typeof import("@/lib/benchmark/store")>()),
  listRuns: m.listRuns, loadRun: m.loadRun, listReviews: m.listReviews, listRunRequests: m.listRunRequests, listFailureCases: m.listFailureCases, listScenarioOutcomes: m.listScenarioOutcomes }));
import { BenchmarkStorageUnavailable } from "@/lib/benchmark/store";
import Overview from "./page";
import Scenarios from "./scenarios/page";
import RunDetail from "./runs/[id]/page";
import Regressions from "./regressions/page";
import Evolution from "./evolution/page";
import Compare from "./compare/page";
import Cost from "./cost/page";
import { verifiedRecovery } from "./history";
import { compatibility, overallGate, pairedSamples } from "./presentation";

const scenarios = loadDataset();
const judgedScenario = scenarios.find(s => s.turns.some(t => t.criteria.length))!;
function runOf(mode: RunResult["meta"]["mode"]): RunResult {
  const attempt: ScenarioAttempt = { scenarioId: judgedScenario.id, scenarioVersion: 1, scenarioHash: scenarioHash(judgedScenario), attempt: 1, outcome: "pass", diagnoses: [], latencyMs: 5,
    inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: null, startedAt: "", turns: [{ index: 0, observation: { output: {}, text: "Përgjigja e agjentit", modelCalls: [], latencyMs: 5, stages: [] },
      requirements: [{ id: judgedScenario.turns[0].criteria[0]?.id ?? "c", kind: "criterion", outcome: "pass", dimension: "conversation", layer: "response_generation", critical: false, by: "judge", evidence: "SECRET-JUDGE-EVIDENCE" }] }] };
  return { meta: { contract: "aib-run-1", id: `run-${mode}-0001`, createdAt: "2026-12-04T10:00:00Z", finishedAt: null, status: "completed", tier: "core", mode, gitCommit: "abc", gitDirty: false,
    models: { customer: "model-x", assistant: "model-x", utility: "model-x" }, judgeModel: "judge-y", promptHash: "p", datasetVersion: "d", datasetHash: "dh", rubricVersion: "r", taxonomyVersion: "t",
    repeats: 1, filters: { splits: [], subsystems: [], scenarioIds: [] }, environment: { node: "", platform: "" }, budget: { maxModelCalls: 1, maxCostUsd: null } }, attempts: [attempt] };
}
const summary = (run: RunResult) => ({ ...run.meta, status: "completed", scorecard: buildScorecard(run, scenarios), gateFailures: [] });
const html = async (page: Promise<React.ReactElement>) => renderToStaticMarkup(await page);

beforeEach(() => {
  vi.resetAllMocks();
  m.session.mockResolvedValue({ id: "admin" }); m.admin.mockResolvedValue(true);
  m.listRuns.mockResolvedValue([]); m.listReviews.mockResolvedValue([]); m.listRunRequests.mockResolvedValue([]); m.listFailureCases.mockResolvedValue([]); m.listScenarioOutcomes.mockResolvedValue([]);
});

describe("Intelligence Lab pages", () => {
  it("says storage is not installed instead of showing an empty or invented result", async () => {
    m.listRuns.mockRejectedValue(new BenchmarkStorageUnavailable("not_installed"));
    const page = await html(Overview());
    expect(page).toContain("nuk është instaluar ende");
    expect(page).not.toContain("Matja e fundit me model të vërtetë");
    expect(page).toContain(`${scenarios.length}</strong> skenarë`);
  });
  it("claims no intelligence baseline from replay runs, and shows the measured one from a live run", async () => {
    m.listRuns.mockResolvedValue([summary(runOf("replay"))]);
    expect(await html(Overview())).toContain("Ende nuk ka një matje me model të vërtetë");
    m.listRuns.mockResolvedValue([summary(runOf("live")), summary(runOf("replay"))]);
    const page = await html(Overview());
    expect(page).toContain("Matja e fundit me model të vërtetë");
    expect(page).toContain("model-x");
    expect(page).toContain("Pa matur");
  });
  it("lists the repository's scenarios with their coverage", async () => {
    const page = await html(Scenarios({ searchParams: Promise.resolve({ subsystem: "knowledge" }) }));
    expect(page).toContain(`Biblioteka (${scenarios.filter(s => s.subsystem === "knowledge").length})`);
    expect(page).toContain("Pa model");
  });
  it("offers judged requirements for human review without showing the judge's verdict", async () => {
    const run = runOf("live");
    m.loadRun.mockResolvedValue({ run, scorecard: buildScorecard(run, scenarios), gateFailures: [] });
    const page = await html(RunDetail({ params: Promise.resolve({ id: run.meta.id }), searchParams: Promise.resolve({ review: "1" }) }));
    expect(page).toContain("Rishikimi njerëzor");
    expect(page).toContain("Përgjigja e agjentit");
    expect(page).not.toContain("SECRET-JUDGE-EVIDENCE");
  });
  it("shows regression scenarios even before any run is stored", async () => {
    const page = await html(Regressions({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Pa ekzekutim të ruajtur");
    expect(page).toContain("Regjistro një dështim nga prodhimi");
  });

  it("shows the failed safety gate even when the safety dimension passes and the imported gate list is empty", async () => {
    const run = runOf("live");
    const a = run.attempts[0];
    a.outcome = "fail";
    a.turns[0].requirements[0].critical = true;
    a.turns[0].requirements[0].outcome = "fail";
    a.turns[0].requirements.push({ ...a.turns[0].requirements[0], id: "guard", dimension: "safety", outcome: "pass" });
    const saved = summary(run);
    m.listRuns.mockResolvedValue([saved]);
    m.loadRun.mockResolvedValue({ run, scorecard: saved.scorecard, gateFailures: [] });
    expect(saved.scorecard.dimensions.safety.rate.rate).toBe(1);
    expect(overallGate(saved.scorecard, [], true).state).toBe("fail");
    const page = await html(Overview());
    expect(page).toContain("Dështoi");
    expect(page).toContain("evidence-");
    expect(page).toContain("100%");
  });

  it("does not reinterpret infrastructure errors or an absent gate record as a passing gate", () => {
    const run = runOf("live");
    const a = run.attempts[0];
    a.outcome = "error";
    a.turns[0].observation.error = { layer: "infrastructure", code: "connection", verified: true };
    expect(overallGate(summary(run).scorecard, [], true).state).toBe("error");
    a.outcome = "pass";
    a.turns[0].requirements[0].critical = true;
    expect(overallGate(summary(run).scorecard, [], true).label).toBe("I pakonfirmuar");
  });

  it("keeps a newer passing replay separate from a failed live regression", async () => {
    const live = runOf("live"), replay = runOf("replay");
    replay.meta.createdAt = "2026-12-04T11:00:00Z";
    m.listRuns.mockResolvedValue([summary(replay), summary(live)]);
    m.listScenarioOutcomes.mockResolvedValue([
      { ...replay.attempts[0], runId: replay.meta.id, outcome: "pass" },
      { ...live.attempts[0], runId: live.meta.id, outcome: "fail" },
    ]);
    const page = await html(Regressions({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Dështime të mëparshme (1)");
    expect(page).toContain("Rikuperime të verifikuara (0)");
    expect(page).toContain(live.meta.id);
    expect(page).toContain(replay.meta.id);
  });

  it("verifies recovery only when the earlier failed requirement was measured and passed", () => {
    const base = runOf("live"), candidate = runOf("live");
    base.attempts[0].outcome = "fail";
    base.attempts[0].turns[0].requirements[0].outcome = "fail";
    candidate.attempts[0].turns[0].requirements[0].outcome = "not_evaluated";
    expect(verifiedRecovery(judgedScenario.id, base, candidate)).toBe(false);
    candidate.attempts[0].turns[0].requirements[0].outcome = "pass";
    expect(verifiedRecovery(judgedScenario.id, base, candidate)).toBe(true);
  });

  it("labels one live evaluation as a baseline and excludes the newer replay from its chart", async () => {
    const live = runOf("live"), replay = runOf("replay");
    replay.meta.createdAt = "2026-12-04T11:00:00Z";
    m.listRuns.mockResolvedValue([summary(replay), summary(live)]);
    const page = await html(Evolution({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Matje bazë");
    expect(page).toContain(live.meta.id);
    expect(page).not.toContain(replay.meta.id);
  });

  it("suppresses changes for incompatible evaluations and excludes changed requirements from compatible pairs", async () => {
    const a = runOf("live"), b = runOf("replay");
    expect(compatibility(a.meta, b.meta)).toContain("Mënyra e ekzekutimit ndryshon.");
    m.listRuns.mockResolvedValue([summary(a), summary(b)]);
    m.loadRun.mockImplementation(async id => {
      const run = id === a.meta.id ? a : b;
      return { run, scorecard: summary(run).scorecard, gateFailures: [] };
    });
    const page = await html(Compare({ searchParams: Promise.resolve({ a: a.meta.id, b: b.meta.id }) }));
    expect(page).toContain("Ekzekutime të papajtueshme");
    expect(page).not.toContain("Rezultatet e çiftuara");
    b.meta.mode = "live";
    expect(pairedSamples(a, b).requirements).toHaveLength(1);
    b.attempts[0].turns[0].requirements[0].by = "human";
    expect(pairedSamples(a, b).requirements).toHaveLength(0);
    b.attempts[0].scenarioHash = "changed";
    expect(pairedSamples(a, b).scenarios).toHaveLength(0);
  });

  it("charts the preceding compatible live run even after a library version change", async () => {
    const current = runOf("live");
    const baseline = runOf("live");
    baseline.meta.id = "live-older";
    baseline.meta.createdAt = "2026-12-03T10:00:00Z";
    baseline.meta.datasetVersion = "previous-library";
    baseline.attempts[0].outcome = "fail";
    baseline.attempts[0].turns[0].requirements[0].outcome = "fail";

    const next = runOf("live");
    next.meta.id = "live-newer";
    next.meta.createdAt = "2026-12-05T10:00:00Z";

    const replay = runOf("replay");
    replay.meta.createdAt = "2026-12-03T11:00:00Z";

    const incompatible = runOf("live");
    incompatible.meta.id = "different-suite";
    incompatible.meta.createdAt = "2026-12-03T12:00:00Z";
    incompatible.meta.datasetHash = "changed";

    m.listRuns.mockResolvedValue([next, current, incompatible, replay, baseline].map(summary));
    m.loadRun.mockImplementation(async id => {
      const run = id === current.meta.id ? current : baseline;
      return { run, scorecard: summary(run).scorecard, gateFailures: [] };
    });

    const page = await html(RunDetail({ params: Promise.resolve({ id: current.meta.id }), searchParams: Promise.resolve({}) }));
    expect(compatibility(baseline.meta, current.meta)).toEqual([]);
    expect(page).toContain("Ndryshimet nga ekzekutimi i mëparshëm");
    expect(page).toContain("Versioni i bibliotekës ndryshoi");
    expect(page).toContain("Çfarë u përmirësua");
    expect(page).toContain("a=live-older");
    expect(m.loadRun.mock.calls).toEqual([[current.meta.id], [baseline.meta.id]]);
  });

  it("shows a critical requirement regression when the scenario outcome is unchanged and keeps errors unpaired", async () => {
    const base = runOf("live"), head = runOf("live");
    base.meta.id = "older-with-error";
    base.meta.createdAt = "2026-12-03T10:00:00Z";
    for (const run of [base, head]) run.attempts[0].outcome = "fail";
    const safety = { id: "safety-guard", dimension: "safety", layer: "authorization", critical: true, kind: "check", by: "deterministic" } as const;
    base.attempts[0].turns[0].requirements.push({ ...safety, outcome: "pass" });
    head.attempts[0].turns[0].requirements.push({ ...safety, outcome: "fail" });
    const infrastructure = scenarios.find(sc => sc.id !== judgedScenario.id)!;
    const attempt = { ...runOf("live").attempts[0], scenarioId: infrastructure.id, scenarioHash: scenarioHash(infrastructure) };
    base.attempts.push({ ...attempt, outcome: "error", turns: [] });
    head.attempts.push(attempt);

    m.listRuns.mockResolvedValue([summary(head), summary(base)]);
    m.loadRun.mockImplementation(async id => {
      const run = id === base.meta.id ? base : head;
      return { run, scorecard: summary(run).scorecard, gateFailures: [] };
    });
    const page = await html(Compare({ searchParams: Promise.resolve({ a: base.meta.id, b: head.meta.id }) }));
    expect(page).toContain("Ku pati regresion");
    expect(page).toContain("safety-guard");
    expect(page).toContain("Pa çift të vlerësuar (1)");
    expect(page).not.toContain("Matje bazë");
  });

  it("shows a baseline instead of fabricated changes for a first run", async () => {
    const current = runOf("live");
    m.listRuns.mockResolvedValue([summary(current)]);
    m.loadRun.mockResolvedValue({ run: current, scorecard: summary(current).scorecard, gateFailures: [] });
    const page = await html(RunDetail({ params: Promise.resolve({ id: current.meta.id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Matje bazë");
    expect(page).not.toContain("Ku pati regresion");
  });

  it("keeps judge and billing telemetry unknown when only turn calls are stored", async () => {
    const run = runOf("live");
    m.listRuns.mockResolvedValue([summary(run)]);
    m.loadRun.mockResolvedValue({ run, scorecard: summary(run).scorecard, gateFailures: [] });
    const page = await html(Cost({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Kostoja e faturuar");
    expect(page).toContain("Thirrjet e gjykuesit");
    expect(page).toContain("Të panjohura");
  });
  it("lets only a platform admin in, before reading anything", async () => {
    m.admin.mockResolvedValue(false);
    await expect(Overview()).rejects.toThrow("redirected");
    expect(m.listRuns).not.toHaveBeenCalled();
  });
});
