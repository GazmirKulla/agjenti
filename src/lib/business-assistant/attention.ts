import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticatedReadClient } from "@/lib/auth/read-client";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { BriefingError } from "./briefing";
import { hasRecoverableWork } from "./persistence-model";
import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import { applyOwnerFeedback, SNOOZE_HOURS, workflowNeedsAttention, type AttentionItem, type AttentionSnapshot, type FeedbackRow, type OwnerFeedback } from "./attention-model";
import { openReviewFindings } from "@/lib/knowledge/review-check";

/** Each source is read through the current user's RLS, scoped again by business.
 * No task/status copies, provider calls or business writes are made by a refresh. */
export async function loadAttention(slug: string, request?: Request): Promise<AttentionSnapshot> {
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const { db, user } = identity;
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) throw new BriefingError(403);
  const snapshot = await readAttentionEvidence(db, { businessId: access.business.id, userId: user.id, slug: access.business.slug });
  const membership = await db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: "inbox" });
  if (membership.error) throw new BriefingError(503);
  if (membership.data !== true) throw new BriefingError(403);
  const feedback = await readOwnerFeedback(access.business.id, user.id);
  return { ...snapshot, items: applyOwnerFeedback(snapshot.items, feedback, attentionFingerprint, Date.now()) };
}

/** The item as the owner saw it: the same as the SQL monitor's md5(title || E'\n' || detail). */
export const attentionFingerprint = (item: Pick<AttentionItem, "title" | "detail">) => createHash("md5").update(`${item.title}\n${item.detail}`).digest("hex");

/** The owner's own choices, latest first; a business's items are never read across owners. */
async function readOwnerFeedback(businessId: string, userId: string): Promise<FeedbackRow[]> {
  const { data, error } = await createServiceSupabase().from("business_attention_feedback").select("source_id,state,fingerprint,snoozed_until,created_at")
    .eq("business_id", businessId).eq("user_id", userId).eq("origin", "owner").order("created_at", { ascending: false }).limit(500);
  if (error) throw new BriefingError(503);
  return data ?? [];
}

/**
 * Records what the owner did with an item on Kreu. The item must be one the business has right now, read again from
 * the evidence: its kind and fingerprint come from there, never from the request. Changes nothing in the business.
 */
export async function recordAttentionFeedback(slug: string, sourceId: string, feedback: OwnerFeedback, request?: Request) {
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const { db, user } = identity;
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) throw new BriefingError(403);
  const membership = await db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: "inbox" });
  if (membership.error) throw new BriefingError(503);
  if (membership.data !== true) throw new BriefingError(403);
  const snapshot = await readAttentionEvidence(db, { businessId: access.business.id, userId: user.id, slug: access.business.slug });
  const item = snapshot.items.find(candidate => candidate.id === sourceId);
  // Gone since the owner's page was read (resolved, or never this business's): nothing to record.
  if (!item) throw new BriefingError(409);
  const { error } = await createServiceSupabase().from("business_attention_feedback").insert({
    business_id: access.business.id, user_id: user.id, source_id: item.id, kind: item.kind, state: feedback.state,
    reason: feedback.state === "dismissed" ? feedback.reason : null, fingerprint: attentionFingerprint(item),
    snoozed_until: feedback.state === "snoozed" ? new Date(Date.now() + SNOOZE_HOURS * 3600_000).toISOString() : null,
  });
  if (error) throw new BriefingError(503);
}
/** Internal source reader, shared with the authenticated route and scheduled monitor.
 * Callers establish the scope; every private source is also filtered by owner. */
export async function readAttentionEvidence(db: SupabaseClient, scope: { businessId: string; userId: string; slug: string }): Promise<AttentionSnapshot> {
  const businessId = scope.businessId, user = { id: scope.userId };
  const base = `/b/${encodeURIComponent(scope.slug)}`;
  const sources: { name: string; read: () => Promise<AttentionItem[]> }[] = [
    { name: "Planet me hapa", read: async () => {
      const result = await db.from("business_operation_plans").select("id,title,state").eq("business_id", businessId).eq("user_id", user.id)
        .in("state", ["pending", "blocked"]).order("updated_at", { ascending: false }).limit(20);
      if (result.error) throw result.error;
      return (result.data ?? []).map(plan => ({ id: `operation-plan:${plan.id}`, kind: "operation_plan" as const, title: plan.title,
        detail: `Plani ${plan.id}: ${plan.state === "blocked" ? "kërkon kontroll të hapit të ndërprerë" : "pret konfirmimin tënd"}.`,
        href: `${base}/activity`, action: "Shiko punët" }));
    } },

    { name: "Planet e tua", read: async () => {
      const result = await db.from("assistant_conversations")
        .select("id,title,plan_revision").eq("business_id", businessId).eq("owner_user_id", user.id)
        .is("deleted_at", null).is("archived_at", null).gt("plan_revision", 0)
        .order("updated_at", { ascending: false }).limit(20);
      if (result.error) throw result.error;
      const plans = await Promise.all((result.data ?? []).map(async conversation => {
        const plan = await db.from("assistant_plan_snapshots").select("snapshot")
          .eq("conversation_id", conversation.id).eq("revision", conversation.plan_revision).maybeSingle();
        if (plan.error) throw plan.error;
        if (!hasRecoverableWork(plan.data?.snapshot)) return null;
        return { id: `conversation:${conversation.id}`, kind: "conversation" as const,
          title: conversation.title, detail: "Ke një propozim të pambyllur. Rishqyrtoje përpara çdo veprimi.",
          href: `${base}?assistantThread=${conversation.id}`, action: "Vazhdo bisedën", conversationId: conversation.id };
      }));
      return plans.filter((item): item is NonNullable<typeof item> => item !== null);
    } },
    { name: "Procesi i biznesit", read: async () => {
      const result = await db.from("visual_workflows").select("draft,published_version_id")
        .eq("business_id", businessId).maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) return [];
      const workflow = result.data;
      let published: unknown = null;
      if (workflow.published_version_id) {
        const version = await db.from("visual_workflow_versions").select("graph")
          .eq("business_id", businessId).eq("id", workflow.published_version_id).single();
        if (version.error) throw version.error;
        published = version.data.graph;
      }
      return workflowNeedsAttention(workflow.draft, published)
        ? [{ id: "workflow:draft", kind: "workflow", title: "Proces me ndryshime të papublikuara",
          detail: "Drafti nuk është ende sjellja aktive. Rishiko ndryshimet dhe provo procesin.", href: `${base}/workflows`, action: "Rishiko procesin" }] : [];
    } },
    // Drafts saved before changes applied directly: they wait for the owner, never activate on their own.
    { name: "Udhëzimet e Agjentit", read: async () => {
      const result = await db.from("ai_agents").select("id,name").eq("business_id", businessId).not("configuration_draft", "is", null).limit(2);
      if (result.error) throw result.error;
      return (result.data ?? []).map(agent => ({ id: `agent-draft:${agent.id}`, kind: "agent_draft" as const, title: `Ndryshime të pazbatuara te udhëzimet e ${agent.name}`,
        detail: "Agjenti nuk i përdor ende. Zbatoji ose hidhi poshtë te Agjenti → Si flet dhe kur thërret stafin.", href: `${base}/agents`, action: "Shqyrto ndryshimet" }));
    } },
    // The daily review found duplicates or contradictions in what the Agent reads, and that content has not changed since.
    { name: "Njohuritë e Agjentit", read: async () => {
      const findings = await openReviewFindings(db, businessId);
      if (!findings) return [];
      // Kinds without counts: a new review groups the same duplicates differently, so a number here would not match the page.
      const parts = [findings.conflict && "kundërthënie", findings.merge && "dyfishime",
        findings.profile && "fakte që i takojnë profilit", findings.instructions && "fakte brenda udhëzimeve"].filter(Boolean);
      return parts.length ? [{ id: "knowledge-review", kind: "knowledge_review" as const, title: "Agjenti lexon informacion që duhet rishikuar",
        detail: `Rishikimi gjeti ${parts.join(", ")}. Asgjë nuk ndryshoi; zgjidh çfarë të zbatosh.`,
        href: `${base}/agents/learn?tab=shqyrtim#riorganizo`, action: "Rishiko dhe riorganizo" }] : [];
    } },
    { name: "Bisedat e stafit", read: async () => {
      const result = await db.from("conversation_states").select("conversation_id,conversations!inner(id)", { count: "exact", head: true })
        .eq("business_id", businessId).eq("conversations.business_id", businessId).eq("conversations.status", "paused")
        .or("collected->>staffHandoff.eq.true,and(collected->visual->>status.eq.handoff,or(collected->visual->>advisory.is.null,collected->visual->>advisory.eq.false))");
      if (result.error || result.count === null) throw result.error ?? Error("count_unavailable");
      return result.count > 0 ? [{ id: "handoff:open", kind: "handoff", title: `${result.count} biseda të kaluara te stafi`,
        detail: "Kontrollo nëse kërkojnë ndjekje. Kalimi te stafi nuk provon se klienti ende pret përgjigje.", href: `${base}/inbox`, action: "Kontrollo bisedat" }] : [];
    } },
    { name: "Sinkronizimi i rezervimeve", read: async () => {
      const result = await db.from("bookings").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("sync_status", "error");
      if (result.error || result.count === null) throw result.error ?? Error("count_unavailable");
      return result.count > 0 ? [{ id: "booking:sync", kind: "booking_sync", title: `${result.count} rezervime me gabim sinkronizimi`,
        detail: "Rezervimet ekzistojnë. Kontrollo lidhjen dhe sinkronizimin; mos i krijo sërish.", href: `${base}/bookings`, action: "Kontrollo rezervimet" }] : [];
    } },
    { name: "Pyetjet e klientëve", read: async () => {
      // Questions the Agent could not answer from its knowledge; each answered one lets it write to the customers who wait.
      const [result, waits] = await Promise.all([
        db.from("knowledge_requests").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "open"),
        db.from("knowledge_request_conversations").select("id,conversations!inner(last_inbound_at,channel)").eq("business_id", businessId).eq("status", "waiting"),
      ]);
      if (result.error || result.count === null) throw result.error ?? Error("count_unavailable");
      if (waits.error) throw waits.error;
      // The Agent can write only within 24 hours of the customer's last message: those with under 6 hours left are urgent.
      const now = Date.now();
      const chats = (waits.data ?? []).map(row => row.conversations as unknown as { last_inbound_at: string | null; channel: string });
      const urgent = chats.filter(chat => chat.channel !== "panel" && chat.last_inbound_at && Date.parse(chat.last_inbound_at) + 24 * 3600_000 - now < 6 * 3600_000).length;
      const waiting = chats.filter(chat => chat.channel !== "panel").length;
      return result.count > 0 ? [{ id: "knowledge-request:open", kind: "knowledge_request", title: result.count === 1 ? "1 pyetje e klientëve pret përgjigjen tënde" : `${result.count} pyetje të klientëve presin përgjigjen tënde`,
        detail: `${waiting ? `${waiting === 1 ? "1 klient pret" : `${waiting} klientë presin`}${urgent ? `; për ${urgent} prej tyre Agjenti mund të shkruajë vetëm edhe më pak se 6 orë` : ""}. ` : ""}Kur përgjigjesh, Agjenti u shkruan atyre që biseda ende e lejon (24 orë nga mesazhi i tyre i fundit).`,
        href: `${base}/agents/learn?tab=shqyrtim#pyetjet`, action: "Përgjigju" }] : [];
    } },
  ];
  const results = await Promise.allSettled(sources.map(source => source.read()));
  return { items: results.flatMap(result => result.status === "fulfilled" ? result.value : []),
    unavailable: results.flatMap((result, index) => result.status === "rejected" ? [sources[index].name] : []),
    checkedAt: new Date().toISOString() };
}
