"use server";
import { z } from "zod";
import { buildScenarios } from "@/lib/agent-testing/scenarios";
import { DAILY_USD, MAX_OWN_USD, approveSnapshot, cancelTest, latestSnapshot, listTests, loadTest, sameness } from "@/lib/agent-testing/store";
import { requireLabAdmin } from "../shared";
import { available, prepareTest, startTest } from "./flow";
import { OPEN } from "./labels";
import type { WindowState } from "./window-state";

const uuid = z.string().uuid();
const guarded = async (read: () => Promise<WindowState>): Promise<WindowState> => { const result = await available(read); return result.ok ? result.data : { step: "error", code: result.code }; };
const view = async (id: string): Promise<WindowState> => { const test = await loadTest(id); return test ? { step: "test", view: { run: test.run, titles: test.titles, groups: test.groups, results: test.results, live: test.live, same: test.same } } : { step: "error", code: "unavailable" }; };

async function ready(business: string, userId: string): Promise<WindowState> {
  const runs = (await listTests()).filter(run => run.businessId === business), open = runs.find(run => OPEN.includes(run.status));
  if (open) return view(open.id);
  const result = await prepareTest(business, userId);
  if (result.ok) return { step: "choose", scenarios: buildScenarios(result.snapshot.content).map(({ id, title, about, group }) => ({ id, title, about, group })), last: runs[0]?.id ?? null, same: sameness(result.snapshot.content), own: MAX_OWN_USD, daily: DAILY_USD };
  if (result.code !== "texts_changed") return { step: "error", code: result.code };
  const snapshot = await latestSnapshot(business);
  return snapshot ? { step: "approve", snapshot: snapshot.id, hash: snapshot.hash, texts: snapshot.content.freeText } : { step: "error", code: "unavailable" };
}
export async function openTestWindow(business: string) {
  const user = await requireLabAdmin();
  return guarded(() => ready(uuid.parse(business), user.id));
}
export async function approveInWindow(business: string, snapshot: string, hash: string) {
  const user = await requireLabAdmin();
  return guarded(async () => await approveSnapshot(uuid.parse(snapshot), z.string().parse(hash), user.id) ? ready(uuid.parse(business), user.id) : { step: "error", code: "snapshot_changed" });
}
export async function startInWindow(business: string, scenarios: string[], limit: number) {
  const user = await requireLabAdmin();
  return guarded(async () => {
    const result = await startTest(uuid.parse(business), user.id, z.array(z.string()).max(30).parse(scenarios), z.number().parse(limit));
    if (result.ok) return view(result.id);
    return result.code === "texts_changed" ? ready(uuid.parse(business), user.id) : { step: "error", code: result.code };
  });
}
export async function readTestInWindow(id: string) { await requireLabAdmin(); return guarded(() => view(uuid.parse(id))); }
export async function stopInWindow(id: string) {
  await requireLabAdmin();
  return guarded(async () => { await cancelTest(uuid.parse(id)); return view(id); });
}
