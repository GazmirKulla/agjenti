import { createServiceSupabase } from "@/lib/supabase/service";
import type { Detector } from "./attention-model";
import type { FeatureSwitch } from "./feature-switches";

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

/** One of the other per-business switches (feature-switches.ts), each through its own admin-only SQL function. */
export async function saveFeatureSwitch(businessId: string, adminId: string, feature: FeatureSwitch, enabled: boolean) {
  const db = createServiceSupabase(), base = { p_business: businessId, p_user: adminId, p_enabled: enabled };
  switch (feature) {
    case "attention_findings": return db.rpc("set_attention_findings", base);
    case "proactive_actions": return db.rpc("set_proactive_actions", base);
    case "action_continuations": case "learning_reflection": return db.rpc("set_learning_feature", { ...base, p_feature: feature });
    case "reference_context": case "reference_vision": case "message_corrections": case "product_intro": return db.rpc("set_reference_feature", { ...base, p_feature: feature });
    case "assistant_surfaces": case "assistant_analytics": return db.rpc("set_assistant_feature", { ...base, p_feature: feature });
  }
}
