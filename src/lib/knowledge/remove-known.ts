"use server";
import { revalidatePath } from "next/cache";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ConfigurationError, saveConfiguration, type ConfigurationRequest } from "@/lib/agent-configuration/service";
import type { KnownItem } from "./known-item";

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/** The removal as one versioned configuration change (Rikthe brings it back). */
function removalRequest(item: KnownItem): ConfigurationRequest | null {
  switch (item?.kind) {
    case "knowledge": return isId(item.id) && typeof item.stamp === "string" ? { type: "knowledge.delete", id: item.id, expected: item.stamp } : null;
    case "lesson": return isId(item.id) && Number.isInteger(item.stamp) ? { type: "training.delete", id: item.id, revision: item.stamp } : null;
    default: return null;
  }
}

export async function removeKnownItem(slug: string, item: KnownItem) {
  let actor;
  try { actor = await manualCommandActor(slug); } catch (error) { return { error: (error as Error).message }; }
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
