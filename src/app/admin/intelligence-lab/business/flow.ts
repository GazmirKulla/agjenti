import "server-only";
import { buildScenarios } from "@/lib/agent-testing/scenarios";
import { AgentTestUnavailable, keepApproval, latestSnapshot, readConfiguration, requestTest } from "@/lib/agent-testing/store";

/** A controlled storage failure as a state the page shows. */
export async function available<T>(read: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; code: string }> {
  try { return { ok: true, data: await read() }; } catch (error) { if (error instanceof AgentTestUnavailable) return { ok: false, code: error.code }; throw error; }
}

/** The test is about the business as it is now. Texts that nobody has read yet stop it (`texts_changed`). */
export async function prepareTest(business: string, userId: string) {
  const read = await readConfiguration(business, userId);
  if (!read.ok) return { ok: false as const, code: `${read.code}: ${read.at.join(", ")}`.slice(0, 300) };
  if (!await keepApproval(business, read.id, userId)) return { ok: false as const, code: "texts_changed" };
  const snapshot = await latestSnapshot(business);
  return snapshot?.approvedAt && snapshot.id === read.id ? { ok: true as const, snapshot } : { ok: false as const, code: "agent_test_snapshot_not_approved" };
}
export async function startTest(business: string, userId: string, wanted: string[], limit: number): Promise<{ ok: true; id: string } | { ok: false; code: string }> {
  const ready = await prepareTest(business, userId);
  if (!ready.ok) return ready;
  const scenarioIds = buildScenarios(ready.snapshot.content).map(item => item.id).filter(id => wanted.includes(id));
  if (!scenarioIds.length) return { ok: false, code: "no_scenario" };
  if (!(limit > 0 && limit <= 5)) return { ok: false, code: "invalid_limit" };
  return requestTest({ snapshotId: ready.snapshot.id, scenarioIds, maxCostUsd: limit }, userId);
}
