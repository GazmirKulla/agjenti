"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ConfigurationError, saveConfiguration, type ConfigurationRequest } from "@/lib/agent-configuration/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { requireModuleAllowed } from "@/lib/dashboard/modules/entitlements";

import type { KnownItem } from "./known-item";

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
const sections = ["identity", "contacts", "location", "hours"] as const;

/** The removal as one versioned configuration change (Rikthe brings it back); a catalog is outside it. */
function removalRequest(item: KnownItem): ConfigurationRequest | null {
  switch (item?.kind) {
    case "knowledge": return isId(item.id) && typeof item.stamp === "string" ? { type: "knowledge.delete", id: item.id, expected: item.stamp } : null;
    case "lesson": return isId(item.id) && Number.isInteger(item.stamp) ? { type: "training.delete", id: item.id, revision: item.stamp } : null;
    case "profile": return sections.includes(item.section) ? { type: "profile.set", patch: { [item.section]: {} }, ...(typeof item.stamp === "string" ? { expected: item.stamp } : {}) } : null;
    case "escalation": return { type: "behavior.set", escalation: "off" };
    default: return null;
  }
}

/**
 * Mëso Agjentin → Çfarë di Agjenti → Fshi: removes one item the agent reads, whatever its kind. Knowledge, lessons, a
 * profile section and the staff rule go through the versioned configuration (restorable with Rikthe); a link or
 * document is deleted with its index. Scoped to the business; a version that changed meanwhile is refused.
 */
export async function removeKnownItem(slug: string, item: KnownItem) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
  if (item?.kind === "catalog") {
    if (!isId(item.id)) return { error: "Zgjedhja nuk është e vlefshme." };
    try { await requireModuleAllowed(actor.business.id, "catalogs"); } catch { return { error: "Moduli Katalogët nuk është i lejuar." }; }
    const db = createServiceSupabase();
    const { data, error } = await db.from("catalogs").delete().eq("business_id", actor.business.id).eq("id", item.id).select("storage_path");
    if (error || !data?.length) return { error: "Linku nuk u fshi. Rifresko faqen." };
    if (data[0].storage_path) await db.storage.from("business-catalogs").remove([data[0].storage_path]);
    revalidatePath(`/b/${actor.business.slug}`, "layout");
    return { success: "U fshi. Agjenti nuk e përdor më." };
  }
  const request = removalRequest(item);
  if (!request) return { error: "Zgjedhja nuk është e vlefshme." };
  try {
    await saveConfiguration(actor.business.id, actor.userId, [request], "owner");
    revalidatePath(`/b/${actor.business.slug}`, "layout");
    return { success: "U fshi. Mund ta kthesh te Historiku i ndryshimeve." };
  } catch (error) {
    if (error instanceof ConfigurationError && error.code === "stale") return { error: "Ndryshoi ndërkohë. Rifresko faqen dhe provo përsëri." };
    return { error: error instanceof ConfigurationError ? error.message : "Nuk u fshi. Asgjë nuk ndryshoi." };
  }
}
