import { createServiceSupabase } from "@/lib/supabase/service";
import type { Detector } from "./attention-model";

export async function saveAttentionPilot(businessId: string, adminId: string, detectors: Detector[], expected: number) {
  return createServiceSupabase().rpc("set_attention_detectors", {
    p_business: businessId, p_user: adminId, p_detectors: detectors, p_expected: expected,
  });
}

/** "Kupto rastin" for one business: off by default, switched only by a platform admin (set_attention_understanding). */
export async function saveAttentionUnderstanding(businessId: string, adminId: string, enabled: boolean) {
  return createServiceSupabase().rpc("set_attention_understanding", { p_business: businessId, p_user: adminId, p_enabled: enabled });
}

/** Phase 2B for one business: the detector kinds the server reads before the owner opens them; empty (off) by default. */
export async function saveAttentionAutoReading(businessId: string, adminId: string, kinds: Detector[]) {
  return createServiceSupabase().rpc("set_attention_auto_reading", { p_business: businessId, p_user: adminId, p_kinds: kinds });
}
