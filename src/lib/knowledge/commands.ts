import type { CommandActor } from "@/lib/actions/command-actor";
import { knowledgeSource } from "./context";
import { ConfigurationError, saveConfiguration } from "@/lib/agent-configuration/service";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import type { LiveSource } from "./live-source-model";
import { openFoundSource } from "./live-source-ticket";

/**
 * The knowledge editor's Ruaj, also used by contextual activation. It goes through the agent configuration
 * change: applied with the stamp the owner saw, recorded as a version (the previous ones stay restorable).
 */
export async function saveKnowledgeEntry(actor: CommandActor, formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const id = String(formData.get("id") ?? "");
  const expected = String(formData.get("updated_at") ?? "");
  if (!Number.isFinite(Date.parse(expected))) return { error: "Njohuria ndryshoi ose u hoq. Rifresko faqen përpara ruajtjes." };
  try {
    // Activation never rewrites the reviewed text.
    const receipt = formData.get("activation_only") === "true"
      ? await saveConfiguration(actor.business.id, actor.userId, [{ type: "knowledge.active", id, is_active: true, expected }], "owner", requestIdFrom(formData))
      : await saveConfiguration(actor.business.id, actor.userId, [{ type: "knowledge.save", id, title, body, is_active: formData.get("is_active") === "on", expected, ...liveSourceFrom(actor, formData) }], "owner", requestIdFrom(formData));
    readSavedSource(formData, id);
    return { success: receipt.created ? "U zbatua. Agjenti e përdor në përgjigjet e reja sipas gjendjes “Përdoret nga Agjenti”." : "Nuk kishte asgjë për të ndryshuar." };
  } catch (error) { return { error: error instanceof ConfigurationError ? error.message : "Njohuria nuk u ruajt. Provo përsëri." }; }
}

export async function createKnowledgeEntry(actor: CommandActor, form: FormData, id?: string) {
  const title = String(form.get("title") ?? "").trim(), body = String(form.get("body") ?? "").trim();
  const intent = String(form.get("intent_key") ?? "").trim();
  if (intent.length > 120) return { error: "Plotëso titullin dhe përmbajtjen (deri në 8000 karaktere)." };
  try {
    const newId = id ?? randomUUID();
    await saveConfiguration(actor.business.id, actor.userId, [{ type: "knowledge.save", newId, title, body, intent_key: intent || null,
      is_active: form.get("is_active") !== "false", source: knowledgeSource("owner"), ...liveSourceFrom(actor, form) }], "owner", requestIdFrom(form));
    readSavedSource(form, newId);
    return { success: "U zbatua. Njohuria e re përdoret nga Agjenti." };
  } catch (error) { return { error: error instanceof ConfigurationError ? error.message : "Njohuria nuk u krijua. Kontrollo gjendjen para riprovimit." }; }
}

/**
 * The form's live source: a ticket from Gjej burimin (the only way to set one: the owner never types an address),
 * "null" in live_source to remove it, or nothing to keep it.
 */
function liveSourceFrom(actor: CommandActor, form: FormData): { live_source?: LiveSource | null } {
  const ticket = form.get("live_source_ticket");
  if (ticket !== null) {
    const source = openFoundSource(ticket, actor.business.id, actor.userId);
    if (!source) throw new ConfigurationError("Burimi i gjetur ka skaduar ose nuk është i vlefshëm. Shtyp përsëri “Gjej burimin”.");
    return { live_source: source };
  }
  return form.get("live_source") === "null" ? { live_source: null } : {};
}

/** A saved source is read right away, so the owner sees it working; the daily job reads it again when it is due. */
function readSavedSource(form: FormData, id: string) {
  if (form.get("live_source_ticket") === null) return;
  after(async () => {
    const { recordSystem, stepFailure } = await import("@/lib/tracking/system-events");
    await (await import("./live-source")).refreshLiveSources(1, id)
      .catch(error => recordSystem("system.live_source", "failed", { reason: stepFailure("system.live_source", "claim", error, `knowledge:${id}`), ref: `knowledge:${id}` }));
  });
}

/** The form's own request id (rendered with it), so a repeated submit after a timeout writes once. */
function requestIdFrom(form: FormData) {
  const value = String(form.get("request_id") ?? "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
}
