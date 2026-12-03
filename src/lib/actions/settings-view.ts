import { createServiceSupabase } from "@/lib/supabase/service";
import { actionCatalog } from "./catalog";
import { canExecuteAction } from "./access";

export type ActionSettingRow = { action_key: string; automation_allowed: boolean | null; invitation_days: number | null };
export type ProvisionInvitation = {
  id: string; email: string; details: { name?: string } | null; status: string; expires_at: string; token_ciphertext: string;
};

/**
 * Cilësimet → Krijimi i bizneseve: this business's action settings, the user's role in it and
 * whether the user may run each catalog action here. Null when any of them could not be read.
 */
export async function loadActionSettingsView(businessId: string, userId: string) {
  const db = createServiceSupabase();
  const [settings, member, permissions] = await Promise.all([
    db.from("business_action_settings").select("*").eq("business_id", businessId),
    db.from("business_users").select("role").eq("business_id", businessId).eq("user_id", userId).maybeSingle(),
    Promise.all(Object.keys(actionCatalog).map(async key => ({ key, allowed: await canExecuteAction(businessId, userId, key) }))),
  ]);
  if (settings.error || member.error || permissions.some(p => p.allowed === null)) return null;
  return {
    settings: (settings.data ?? []) as ActionSettingRow[],
    role: (member.data?.role ?? null) as string | null,
    allowed: Object.fromEntries(permissions.map(p => [p.key, p.allowed === true])) as Record<string, boolean>,
  };
}

/** The ownership invitations this business sent, newest first; null when they could not be read. */
export async function loadProvisionInvitations(businessId: string): Promise<ProvisionInvitation[] | null> {
  const { data, error } = await createServiceSupabase()
    .from("business_invitations")
    .select("id,email,details,status,expires_at,token_ciphertext")
    .eq("source_business_id", businessId)
    .order("created_at", { ascending: false })
    .limit(50);
  return error ? null : (data ?? []) as ProvisionInvitation[];
}
