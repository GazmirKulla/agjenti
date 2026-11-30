import type { SupabaseClient } from "@supabase/supabase-js";
import { reviewAgentKnowledge, type ReorganizeItem } from "./reorganize-review";

type Db = SupabaseClient;
export type ReviewFindings = Partial<Record<ReorganizeItem["kind"], number>>;
export type ReviewCheck = { business_id: string; content_stamp: string; status: "clean" | "found" | "partial" | "failed"; findings: ReviewFindings; checked_at: string };

const latest = (rows: { updated_at: string }[] | null) => rows?.[0]?.updated_at ?? "-";

/**
 * Which version of what the Agent reads (knowledge, instructions, lessons, public profile) a review saw: the latest
 * change and the count of each, so an edit, an addition and a removal all give a new stamp. Read, never written.
 */
export async function reviewContentStamp(db: Db, businessId: string) {
  const [knowledge, agent, lessons, business] = await Promise.all([
    db.from("knowledge_entries").select("updated_at", { count: "exact" }).eq("business_id", businessId)
      .or("intent_key.is.null,intent_key.neq.service").order("updated_at", { ascending: false }).limit(1),
    db.from("ai_agents").select("updated_at").eq("business_id", businessId).eq("is_active", true).maybeSingle(),
    db.from("agent_training_memories").select("updated_at", { count: "exact" }).eq("business_id", businessId).eq("is_active", true)
      .order("updated_at", { ascending: false }).limit(1),
    db.from("businesses").select("public_profile_updated_at").eq("id", businessId).maybeSingle(),
  ]);
  if (knowledge.error || agent.error || lessons.error || business.error) throw new Error("review_stamp_unavailable");
  return [`k:${knowledge.count ?? 0}:${latest(knowledge.data)}`, `a:${agent.data?.updated_at ?? "-"}`,
    `l:${lessons.count ?? 0}:${latest(lessons.data)}`, `p:${business.data?.public_profile_updated_at ?? "-"}`].join("|");
}

export function countFindings(items: ReorganizeItem[]): ReviewFindings {
  const counts: ReviewFindings = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

/** The businesses whose Agent answers customers, oldest check first; never-checked ones lead. */
export async function reviewCandidates(db: Db, limit = 200) {
  const [live, checks] = await Promise.all([
    db.from("businesses").select("id").eq("auto_reply", true).limit(500),
    db.from("knowledge_review_checks").select("business_id,content_stamp,checked_at"),
  ]);
  if (live.error || checks.error) throw new Error("review_candidates_unavailable");
  const last = new Map((checks.data ?? []).map(row => [row.business_id as string, row as { content_stamp: string; checked_at: string }]));
  return (live.data ?? []).map(row => ({ businessId: row.id as string, last: last.get(row.id as string) ?? null }))
    .sort((a, b) => (a.last ? Date.parse(a.last.checked_at) : 0) - (b.last ? Date.parse(b.last.checked_at) : 0)).slice(0, limit);
}

/**
 * One business: reviewed only when what its Agent reads changed since the last check. The review is the same one the
 * owner starts from Mëso Agjentin and changes nothing; only the counts and the stamp are kept.
 */
export async function checkBusinessKnowledge(db: Db, businessId: string, last: { content_stamp: string } | null,
  review: typeof reviewAgentKnowledge = reviewAgentKnowledge): Promise<"unchanged" | ReviewCheck["status"]> {
  const stamp = await reviewContentStamp(db, businessId);
  if (last?.content_stamp === stamp) return "unchanged";
  const result = await review(businessId, [], 0);
  // Only the first group of a large business is read here; the owner's own review pages through the rest.
  const findings = countFindings(result.items);
  const status: ReviewCheck["status"] = result.items.length ? "found" : result.pages > 1 ? "partial" : "clean";
  const saved = await db.from("knowledge_review_checks").upsert({ business_id: businessId, content_stamp: stamp, status, findings,
    checked_at: new Date().toISOString() }, { onConflict: "business_id" });
  if (saved.error) throw new Error("review_check_not_saved");
  return status;
}

/** For the owner's notice: the last check's findings, only while the content it reviewed is still the current one. */
export async function openReviewFindings(db: Db, businessId: string): Promise<ReviewFindings | null> {
  const check = await db.from("knowledge_review_checks").select("content_stamp,status,findings").eq("business_id", businessId).maybeSingle();
  // Before the migration is applied there is no check yet; the owner's other notices must not become unavailable.
  if (check.error?.code === "42P01" || check.error?.code === "PGRST205") return null;
  if (check.error) throw check.error;
  if (!check.data || check.data.status !== "found") return null;
  if (check.data.content_stamp !== await reviewContentStamp(db, businessId)) return null;
  return check.data.findings as ReviewFindings;
}
