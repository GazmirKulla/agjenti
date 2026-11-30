import { createServiceSupabase } from "@/lib/supabase/service";
import { checkBusinessKnowledge, reviewCandidates } from "@/lib/knowledge/review-check";
import { recordSystem, stepFailure, trackScheduledJob } from "@/lib/tracking/system-events";
export const maxDuration = 180;
// One review is one model call of up to a minute: a run stops starting new ones well before its limit.
const BUDGET_MS = 110_000;

/**
 * Daily: "Rishiko dhe riorganizo" for businesses that answer customers, only when what their Agent reads changed
 * since the last check. Findings become a notice for the owner (Kërkon vëmendje); nothing is changed here.
 */
async function runJob(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const db = createServiceSupabase(), started = Date.now();
  let candidates;
  try { candidates = await reviewCandidates(db); }
  catch { return Response.json({ error: "Bizneset nuk u lexuan." }, { status: 503 }); }
  const counts = { reviewed: 0, unchanged: 0, failed: 0 };
  for (const { businessId, last } of candidates) {
    if (Date.now() - started > BUDGET_MS) break;
    const at = Date.now();
    try {
      const outcome = await checkBusinessKnowledge(db, businessId, last);
      if (outcome === "unchanged") { counts.unchanged++; continue; }
      counts.reviewed++;
      await recordSystem("system.knowledge_review", outcome === "found" ? "found" : outcome === "partial" ? "partial" : "clean", { businessId, durationMs: Date.now() - at });
    } catch (error) {
      counts.failed++;
      await recordSystem("system.knowledge_review", "failed", { businessId, reason: stepFailure("system.knowledge_review", "review", error), durationMs: Date.now() - at });
      // The next run tries again: the stamp is saved only after a completed review.
    }
  }
  return Response.json({ ...counts, deferred: candidates.length - counts.reviewed - counts.unchanged - counts.failed });
}

/** Each run is recorded in Shëndeti i Agjentit: how it ended and, when it failed, why. */
export const GET = (request: Request) => trackScheduledJob("knowledge-review", () => runJob(request));
