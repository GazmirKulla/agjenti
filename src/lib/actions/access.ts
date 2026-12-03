import { createServiceSupabase } from "@/lib/supabase/service";
import type { ActionKey } from "./catalog";
export async function requireActionAccess(
  businessId: string,
  userId: string | null,
  key: ActionKey,
  automated = false,
) {
  const { data, error } = await createServiceSupabase().rpc(
    "can_execute_business_action",
    {
      p_business: businessId,
      p_user: userId,
      p_action: key,
      p_automated: automated,
    },
  );
  if (error)
    throw new Error(
      "Nuk u verifikuan lejet e veprimit. Kontrollo migrimin e katalogut.",
    );
  if (data !== true)
    throw new Error(
      "Ky veprim nuk lejohet nga paketa, konfigurimi ose roli yt.",
    );
}

/** Whether this user may run the action in this business (a manual run); null when it could not be checked. */
export async function canExecuteAction(businessId: string, userId: string, key: string): Promise<boolean | null> {
  const { data, error } = await createServiceSupabase().rpc("can_execute_business_action", {
    p_business: businessId, p_user: userId, p_action: key, p_automated: false,
  });
  return error ? null : data === true;
}
