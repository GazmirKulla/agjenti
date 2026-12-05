import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import type { AttentionItem, Detector } from "./attention-model";
import { readAttentionEvidence, readOwnerFeedback, noticeCandidates } from "./attention";

const detectorCapability: Record<Detector,string> = {
  waiting_lead: "system.attention_waiting_lead", unanswered_customer: "system.attention_unanswered_customer",
  stalled_order: "system.attention_stalled_order",
};

/** Notifications are observations only. No operation executor is called here. */
export async function monitorBusinessAttention() {
  const db = createServiceSupabase();
  const started = Date.now();
  const preferences = await db.from("business_attention_preferences")
    .select("business_id,user_id,last_items,checked_at,preference_revision,businesses!inner(slug)").eq("enabled", true)
    .order("last_attempt_at", { ascending: true, nullsFirst: true }).limit(100);
  if (preferences.error) throw Error("Nuk u lexuan preferencat e ndjekjes.");
  let checked = 0, created = 0, unavailable = 0;
  const tracked = new Set<string>();
  for (const pref of preferences.data ?? []) {
    if (Date.now() - started > 45000) break;
    const attempt = await db.from("business_attention_preferences").update({ last_attempt_at: new Date().toISOString() })
      .eq("business_id", pref.business_id).eq("user_id", pref.user_id);
    if (attempt.error) { unavailable++; continue; }
    const member = await db.from("business_users").select("user_id").eq("business_id", pref.business_id).eq("user_id", pref.user_id).maybeSingle();
    if (member.error) { unavailable++; continue; }
    if (!member.data) continue;
    const business = pref.businesses as unknown as { slug: string };
    const previous: AttentionItem[] = pref.last_items ?? [];
    const evidence = await readAttentionEvidence(db, { businessId: pref.business_id, userId: pref.user_id, slug: business.slug, previous });
    if (evidence.unavailable.length) {
      for (const run of evidence.runs) await recordSystem(detectorCapability[run.kind], "failed",
        { businessId: pref.business_id, reason: run.failed ? "evidence:read_failed" : "checkpoint:partial_evidence" });
      unavailable++; continue;
    }
    try {
      const feedback = await readOwnerFeedback(pref.business_id, pref.user_id, evidence.items);
      const recorded = await db.rpc("record_attention_check", { p_business: pref.business_id, p_user: pref.user_id,
        p_items: { items: evidence.items, counts: evidence.counts, retain: evidence.retain, resolved: evidence.resolved, revision: evidence.revision,
          preferenceRevision: pref.preference_revision, expected: pref.checked_at ?? null, candidates: noticeCandidates(evidence.items, previous, feedback, Date.now()) } });
      if (recorded.error) throw recorded.error;
      checked++; created += Number(recorded.data ?? 0);
    } catch (error) {
      for (const run of evidence.runs) await recordSystem(detectorCapability[run.kind], "failed", {
        businessId: pref.business_id, reason: stepFailure(detectorCapability[run.kind], "checkpoint", error) });
      unavailable++; continue;
    }
    for (const run of evidence.runs) {
      const key = pref.business_id + ":" + run.kind;
      if (!run.result || tracked.has(key)) continue;
      tracked.add(key);
      await recordSystem(detectorCapability[run.kind], run.result.count ? "found" : "clean",
        { businessId: pref.business_id, ref: String(run.result.count) });
    }
  }
  return { checked, created, unavailable, deferred: (preferences.data?.length ?? 0) - checked - unavailable };
}
