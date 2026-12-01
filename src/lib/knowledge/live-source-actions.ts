"use server";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { findLiveSource } from "./live-source";
import { LIVE_SOURCE_AGES } from "./live-source-model";
import { sealFoundSource } from "./live-source-ticket";

/**
 * Gjej burimin: the owner describes what the Agent reads ("kursi i euros te Iliria Exchange"); the platform's web
 * search chooses the page and the server reads it and verifies the value there. Nothing is saved: the result comes
 * with a sealed ticket that the knowledge form's Ruaj carries back, so only a source found here can be saved.
 */
export async function findSourceForKnowledge(slug: string, input: { purpose?: unknown; maxAgeMinutes?: unknown }) {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  const purpose = typeof input?.purpose === "string" ? input.purpose.trim() : "";
  if (purpose.length < 3 || purpose.length > 300) return { error: "Shkruaj çfarë lexon Agjenti, p.sh. “kursi zyrtar i euros te Banka e Shqipërisë” (3–300 karaktere)." };
  if (!LIVE_SOURCE_AGES.includes(input?.maxAgeMinutes as (typeof LIVE_SOURCE_AGES)[number])) return { error: "Zgjidh sa shpesh rifreskohet." };
  const result = await findLiveSource(actor.business.id, purpose, input.maxAgeMinutes as number).catch(() => ({ error: "unavailable" as const }));
  if ("error" in result) return { error: result.error === "not_found"
    ? "Nuk u gjet një faqe publike ku kjo vlerë lexohet me siguri. Shkruaje më saktë, p.sh. kush e publikon (banka, zyra e këmbimit, shërbimi i motit)."
    : "Kërkimi nuk u përfundua. Provo përsëri pas pak." };
  const { source, why, value, evidence, date } = result.found;
  return { source, why, value, evidence, date, ticket: sealFoundSource(actor.business.id, actor.userId, source) };
}
