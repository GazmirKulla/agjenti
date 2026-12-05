import { createServiceSupabase } from "@/lib/supabase/service";
import type { Detector } from "./attention-model";

export async function saveAttentionPilot(businessId: string, adminId: string, detectors: Detector[], expected: number) {
  return createServiceSupabase().rpc("set_attention_detectors", {
    p_business: businessId, p_user: adminId, p_detectors: detectors, p_expected: expected,
  });
}
