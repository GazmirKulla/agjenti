"use server";
import { revalidatePath } from "next/cache";
import { anonymizeConversation, readPastedConversation } from "@/lib/benchmark/anonymize";
import { approveRunRequest, cancelRunRequest, registerFailureCase, requestRun, reviewFailureCase, saveReview } from "@/lib/benchmark/store";
import { MODEL_MODES, SUBSYSTEMS, TIERS, type ModelMode, type Subsystem, type Tier } from "@/lib/benchmark/taxonomy";
import { requireLabAdmin } from "./shared";

const pick = <T extends string>(value: FormDataEntryValue | null, allowed: readonly T[]) => allowed.includes(String(value) as T) ? String(value) as T : null;

/** Asks for a run. A paid one waits for a second admin and needs a cost limit; the store and the database check both. */
export async function requestRunAction(form: FormData) {
  const user = await requireLabAdmin();
  const tier = pick<Tier>(form.get("tier"), TIERS), mode = pick<ModelMode>(form.get("mode"), MODEL_MODES);
  if (!tier || !mode) return;
  const subsystems = form.getAll("subsystem").map(v => pick<Subsystem>(v, SUBSYSTEMS)).filter((v): v is Subsystem => Boolean(v));
  const model = String(form.get("model") ?? "").trim().slice(0, 80);
  const limit = Number(form.get("maxCostUsd"));
  const maxCostUsd = Number.isFinite(limit) && limit > 0 ? limit : null;
  // A paid run without a cost limit is not asked for; the form says the limit is required.
  if (mode !== "replay" && (!maxCostUsd || !model)) return;
  await requestRun({ tier, mode, subsystems, models: model ? { customer: model, assistant: model, utility: model } : {}, maxCostUsd }, user.id);
  revalidatePath("/admin/intelligence-lab/runs");
}

export async function approveRunAction(form: FormData) {
  const user = await requireLabAdmin();
  await approveRunRequest(String(form.get("id")), user.id);
  revalidatePath("/admin/intelligence-lab/runs");
}

export async function cancelRunAction(form: FormData) {
  await requireLabAdmin();
  await cancelRunRequest(String(form.get("id")));
  revalidatePath("/admin/intelligence-lab/runs");
}

/** A person's own outcome for one judged requirement (Layer C); the judge's verdict is not what is saved. */
export async function reviewAction(form: FormData) {
  const user = await requireLabAdmin();
  const outcome = pick(form.get("outcome"), ["pass", "fail", "unsure"] as const);
  const attempt = Number(form.get("attempt")), turn = Number(form.get("turn"));
  if (!outcome || !Number.isInteger(attempt) || !Number.isInteger(turn)) return;
  const runId = String(form.get("runId"));
  await saveReview({ runId, scenarioId: String(form.get("scenarioId")), scenarioHash: String(form.get("scenarioHash")), attempt, turn,
    requirementId: String(form.get("requirementId")), outcome, note: String(form.get("note") ?? "").trim().slice(0, 2000) || undefined }, user.id);
  revalidatePath(`/admin/intelligence-lab/runs/${encodeURIComponent(runId)}`);
}

/**
 * Registers a production failure: the pasted conversation is anonymized here (formats and the names the reviewer
 * marked) and only that version is stored. The reviewer sees the result on the page before writing a scenario.
 */
export async function registerFailureAction(form: FormData) {
  const user = await requireLabAdmin();
  const subsystem = pick<Subsystem>(form.get("subsystem"), SUBSYSTEMS);
  const description = String(form.get("description") ?? "").trim().slice(0, 2000);
  const messages = readPastedConversation(String(form.get("conversation") ?? ""));
  if (!subsystem || !description || !messages) return;
  const marked = String(form.get("marked") ?? "").split(/[\n,]/).map(v => v.trim()).filter(Boolean);
  const anonymized = anonymizeConversation(messages, marked);
  const code = String(form.get("failureCode") ?? "").trim().slice(0, 120) || null;
  const business = String(form.get("businessId") ?? "").trim();
  await registerFailureCase({ subsystem, failureCode: code, description, messages: anonymized.messages, redactions: anonymized.redactions,
    businessId: /^[0-9a-f-]{36}$/i.test(business) ? business : null }, user.id);
  revalidatePath("/admin/intelligence-lab/regressions");
}

export async function failureDecisionAction(form: FormData) {
  const user = await requireLabAdmin();
  const status = pick(form.get("status"), ["scenario_drafted", "accepted", "rejected"] as const);
  if (!status) return;
  const scenarioId = String(form.get("scenarioId") ?? "").trim().slice(0, 120) || undefined;
  await reviewFailureCase(String(form.get("id")), { status, scenarioId }, user.id);
  revalidatePath("/admin/intelligence-lab/regressions");
}
