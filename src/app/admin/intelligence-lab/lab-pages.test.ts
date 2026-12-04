import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { loadDataset } from "@/lib/benchmark/dataset";
import { buildScorecard } from "@/lib/benchmark/scorecard";
import type { RunResult } from "@/lib/benchmark/run";
import type { ScenarioAttempt } from "@/lib/benchmark/observation";

const m = vi.hoisted(() => ({ session: vi.fn(), admin: vi.fn(), listRuns: vi.fn(), loadRun: vi.fn(), listReviews: vi.fn(), listRunRequests: vi.fn(), listFailureCases: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: m.session, isPlatformAdmin: m.admin }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirected"); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ requestRunAction: vi.fn(), approveRunAction: vi.fn(), cancelRunAction: vi.fn(), reviewAction: vi.fn(), registerFailureAction: vi.fn(), failureDecisionAction: vi.fn() }));
vi.mock("@/lib/benchmark/store", async original => ({ ...(await original<typeof import("@/lib/benchmark/store")>()),
  listRuns: m.listRuns, loadRun: m.loadRun, listReviews: m.listReviews, listRunRequests: m.listRunRequests, listFailureCases: m.listFailureCases }));
import { BenchmarkStorageUnavailable } from "@/lib/benchmark/store";
import Overview from "./page";
import Scenarios from "./scenarios/page";
import RunDetail from "./runs/[id]/page";
import Regressions from "./regressions/page";

const scenarios = loadDataset();
const judgedScenario = scenarios.find(s => s.turns.some(t => t.criteria.length))!;
function runOf(mode: RunResult["meta"]["mode"]): RunResult {
  const attempt: ScenarioAttempt = { scenarioId: judgedScenario.id, scenarioVersion: 1, scenarioHash: "h", attempt: 1, outcome: "pass", diagnoses: [], latencyMs: 5,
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
  m.listRuns.mockResolvedValue([]); m.listReviews.mockResolvedValue([]); m.listRunRequests.mockResolvedValue([]); m.listFailureCases.mockResolvedValue([]);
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
  it("lets only a platform admin in, before reading anything", async () => {
    m.admin.mockResolvedValue(false);
    await expect(Overview()).rejects.toThrow("redirected");
    expect(m.listRuns).not.toHaveBeenCalled();
  });
});
