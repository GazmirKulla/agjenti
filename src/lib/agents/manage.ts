import { createServiceSupabase } from "@/lib/supabase/service";
import { randomUUID } from "node:crypto";
import { uuid } from "@/lib/calendar/model";
import { communicationConfigurationColumns } from "./communication-configuration";
export async function prepareManagedAgent(businessId: string, input: Record<string, unknown>) {
  const db = createServiceSupabase();
  if (input.id !== undefined && !uuid(input.id)) throw Error("Zgjidh një agjent të vlefshëm.");
  const loaded = await db.from("ai_agents").select("id,name,instructions,is_active,updated_at").eq("business_id", businessId).order("id");
  if (loaded.error) throw Error("Agjentët nuk u lexuan.");
  const before = input.id ? loaded.data?.find(agent => agent.id === input.id) : null;
  if (input.id && !before) throw Error("Agjenti nuk u gjet në këtë biznes.");
  if (before && input.instructions !== undefined && input.instructions !== before.instructions)
    throw Error("Ndrysho udhëzimet te Agjenti → Si flet dhe kur thërret stafin; ruajtja zbatohet menjëherë dhe mund të rikthehet.");
  const values = { name: before?.name ?? "", instructions: before?.instructions ?? "", is_active: before?.is_active ?? false, ...input };
  if (typeof values.name !== "string" || !values.name.trim() || values.name.length > 120 || typeof values.instructions !== "string" || !values.instructions.trim() || values.instructions.length > 8000 || typeof values.is_active !== "boolean") throw Error("Plotëso emrin, udhëzimet dhe gjendjen e agjentit.");
  return { id: before?.id ?? randomUUID(), before: before ?? null,
    active: (loaded.data ?? []).filter(agent => agent.is_active).map(agent => agent.id),
    activeNames: (loaded.data ?? []).filter(agent => agent.is_active).map(agent => agent.name),
    values: { name: values.name.trim(), instructions: values.instructions.trim(), is_active: values.is_active } };
}
export async function saveManagedAgent(businessId: string, userId: string, proposal: Awaited<ReturnType<typeof prepareManagedAgent>>) {
  const result = await createServiceSupabase().rpc("save_managed_agent", { p_business: businessId, p_user: userId,
    p_id: proposal.id, p_before: proposal.before, p_active: proposal.active, p_values: proposal.values });
  if (result.error || result.data !== proposal.id) throw Error(result.error?.message === "agent_limit_reached" ? "U arrit limiti i agjentëve të biznesit." : "Agjenti ndryshoi ose nuk u ruajt. Rishqyrto propozimin.");
  return { message: "Konfigurimi i agjentit u ruajt.", path: "agents", id: proposal.id };
}

/** How many agents the business may have. The caller has checked access to the business. */
export async function loadAgentLimit(businessId: string) {
  const db = createServiceSupabase();
  const { data, error } = await db
    .from("businesses")
    .select("allow_multiple_agents")
    .eq("id", businessId)
    .maybeSingle();
  if (error && ["42P01", "PGRST205", "42703"].includes(error.code)) {
    return { allowMultiple: false, maxAgents: 1 };
  }
  if (error) throw new Error("Nuk u ngarkuan të dhënat.");
  const allowMultiple = Boolean(data?.allow_multiple_agents);
  return { allowMultiple, maxAgents: allowMultiple ? 2 : 1 };
}

/** The business's agents with their communication settings, as the behavior page edits them. */
export async function readAgentConfigurations(businessId: string) {
  return createServiceSupabase().from("ai_agents").select(communicationConfigurationColumns).eq("business_id", businessId);
}
