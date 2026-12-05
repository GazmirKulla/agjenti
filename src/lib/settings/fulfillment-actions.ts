"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { storeFulfillment } from "./store";
import { ConfigurationError, saveConfiguration } from "@/lib/agent-configuration/service";
import { proposeFulfillmentFromKnowledge, ProposalUnavailable, type FulfillmentProposal } from "@/lib/fulfillment/from-knowledge";

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/**
 * Owner or platform administrator: the business's delivery and payment (Porositë → Cilësimet → Dorëzimi dhe pagesa), as one whole.
 * `retire`: knowledge entries the owner chose to stop the agent reading, because these settings now say the same;
 * each is switched off through the versioned configuration change (Historiku brings it back), only once the settings are saved.
 */
export async function saveFulfillment(slug: string, configJson: string, retire: { id: string; stamp: string }[] = []) {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  let raw: unknown;
  try { raw = JSON.parse(configJson); } catch { return { error: "Konfigurimi nuk është i vlefshëm." }; }
  const saved = await storeFulfillment(access.business.id, user.id, raw);
  if ("error" in saved) return saved;
  revalidatePath(`/b/${access.business.slug}`, "layout");
  const entries = (Array.isArray(retire) ? retire : []).filter(r => isId(r?.id) && typeof r.stamp === "string").slice(0, 50);
  if (!entries.length) return saved;
  try {
    await saveConfiguration(access.business.id, user.id, entries.map(r => ({ type: "knowledge.active" as const, id: r.id, is_active: false, expected: r.stamp })), "owner");
    return { success: `${saved.success} ${entries.length === 1 ? "Njohuria me të njëjtat rregulla u fik" : `${entries.length} njohuritë me të njëjtat rregulla u fikën`} (i kthen te Historiku i ndryshimeve).` };
  } catch (error) {
    const reason = error instanceof ConfigurationError && error.code === "stale" ? "një njohuri ndryshoi ndërkohë" : "provo t'i fikësh te Njohuritë";
    return { success: `${saved.success} Njohuritë e vjetra nuk u fikën (${reason}).` };
  }
}

/** Reads the business's knowledge for its delivery and payment rules: a draft for the editor; nothing is saved. */
export async function proposeFulfillment(slug: string): Promise<{ error: string } | { proposal: FulfillmentProposal }> {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  try {
    const proposal = await proposeFulfillmentFromKnowledge(access.business.id);
    if (!proposal.config.methods.length && !proposal.config.payments.length) return { error: "Njohuritë nuk përshkruajnë mënyra dërgese ose pagese." };
    return { proposal };
  } catch (error) {
    return { error: error instanceof ProposalUnavailable ? "Njohuritë nuk u lexuan dot tani. Provo përsëri." : error instanceof Error ? error.message : "Njohuritë nuk u lexuan." };
  }
}
