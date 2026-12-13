"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { storeAgentBehavior } from "./behavior";

/** Çfarë bën Agjenti and the activation switches: voice messages, what the agent does when a customer needs a person
 * or knowledge is missing, and whether it takes orders. */
export async function saveAgentBehavior(slug: string, patch: { voice?: boolean; escalation?: string; missingKnowledge?: string; orders?: boolean; nameFromChannel?: boolean; derivedAnswers?: boolean; priceNegotiation?: "fixed" | "ask_owner" }): Promise<{ error?: string; success?: string }> {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  const saved = await storeAgentBehavior(access.business.id, user.id, patch);
  if ("error" in saved) return { error: saved.error };
  revalidatePath(`/b/${access.business.slug}`, "layout");
  return { success: patch.orders === true ? "Agjenti merr porosi për produktet." : patch.orders === false ? "Agjenti nuk merr më porosi; u jep klientëve vetëm informacion për produktet." : "U ruajt. Vlen për mesazhet e reja." };
}
