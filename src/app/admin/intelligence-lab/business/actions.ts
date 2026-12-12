"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { approveSnapshot, approveTest, cancelTest, latestSnapshot, readConfiguration, requestTest } from "@/lib/agent-testing/store";
import { buildScenarios } from "@/lib/agent-testing/scenarios";
import { requireLabAdmin } from "../shared";

const PATH = "/admin/intelligence-lab/business";
const uuid = (value: FormDataEntryValue | null) => /^[0-9a-f-]{36}$/.test(String(value)) ? String(value) : null;
const back = (business: string, error?: string) => redirect(`${PATH}?${new URLSearchParams({ business, ...(error ? { error } : {}) })}`);

export async function readConfigurationAction(form: FormData) {
  const user = await requireLabAdmin(), business = uuid(form.get("business"));
  if (!business) return;
  const result = await readConfiguration(business, user.id);
  back(business, result.ok ? undefined : `${result.code}: ${result.at.join(", ")}`.slice(0, 300));
}
export async function approveSnapshotAction(form: FormData) {
  const user = await requireLabAdmin(), business = uuid(form.get("business")), id = uuid(form.get("snapshot"));
  if (!business || !id) return;
  back(business, await approveSnapshot(id, String(form.get("hash")), user.id) ? undefined : "snapshot_changed");
}
export async function startTestAction(form: FormData) {
  const user = await requireLabAdmin(), business = uuid(form.get("business"));
  if (!business) return;
  const snapshot = await latestSnapshot(business);
  if (!snapshot?.approvedAt || snapshot.id !== form.get("snapshot")) return back(business, "agent_test_snapshot_not_approved");
  const wanted = new Set(form.getAll("scenario").map(String));
  const scenarioIds = buildScenarios(snapshot.content).map(item => item.id).filter(id => wanted.has(id));
  const limit = Number(form.get("limit"));
  if (!scenarioIds.length) return back(business, "no_scenario");
  if (!(limit > 0 && limit <= 5)) return back(business, "invalid_limit");
  const result = await requestTest({ snapshotId: snapshot.id, scenarioIds, maxCostUsd: limit }, user.id);
  if (!result.ok) return back(business, result.code);
  redirect(`${PATH}/${result.id}`);
}
export async function approveTestAction(form: FormData) {
  const user = await requireLabAdmin(), id = uuid(form.get("id"));
  if (!id) return;
  await approveTest(id, user.id);
  revalidatePath(PATH, "layout");
}
export async function cancelTestAction(form: FormData) {
  await requireLabAdmin();
  const id = uuid(form.get("id"));
  if (!id) return;
  await cancelTest(id);
  revalidatePath(PATH, "layout");
}
