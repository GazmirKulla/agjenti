import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticatedReadClient } from "@/lib/auth/read-client";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { BriefingError } from "./briefing";
import { hasRecoverableWork } from "./persistence-model";
import { createHash } from "node:crypto";
import { createServiceSupabase } from "@/lib/supabase/service";
import { applyOwnerFeedback, SNOOZE_HOURS, workflowNeedsAttention, type AttentionItem, type AttentionSnapshot, type FeedbackRow, type OwnerFeedback } from "./attention-model";
import { readDetectors, type EvidenceScope } from "./attention-detectors";
import { ATTENTION_LIMIT, detectorLabels, isDetector, type Detector } from "./attention-model";
import { openReviewFindings } from "@/lib/knowledge/review-check";
import { readMembership } from "./attention-preference";
import { describeSubjects } from "./attention-subjects";

/** Each source is read through the current user's RLS, scoped again by business.
 * No task/status copies, provider calls or business writes are made by a refresh. */
export async function loadAttention(slug: string, request?: Request): Promise<AttentionSnapshot> {
  const { db, businessId, snapshot } = await readVisibleAttention(slug, request);
  // Through the viewer's own client, as the evidence was read: a row their modules do not allow stays out.
  const [items, switched] = await Promise.all([describeSubjects(db, businessId, snapshot.items),
    // The switch only shows the button; the understanding route checks it again. Unreadable: hidden.
    createServiceSupabase().from("businesses").select("attention_understanding").eq("id", businessId).maybeSingle().then(r => r, () => null)]);
  return { ...snapshot, items, ...(switched?.data?.attention_understanding === true ? { understanding: true } : {}) };
}

async function readVisibleAttention(slug: string, request?: Request) {
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const { db, user } = identity;
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) throw new BriefingError(403);
  const snapshot = await readAttentionEvidence(db, { businessId: access.business.id, userId: user.id, slug: access.business.slug });
  const membership = await db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: "inbox" });
  if (membership.error) throw new BriefingError(503);
  if (membership.data !== true) throw new BriefingError(403);
  const feedback = await readOwnerFeedback(access.business.id, user.id, snapshot.items);
  const canGiveFeedback = await isBusinessMember(access.business.id, user.id);
  const { counts, unavailable, checkedAt } = snapshot;
  const more = Object.fromEntries(Object.entries(counts).map(([kind,count]) => [kind, Math.max(0, count - ATTENTION_LIMIT)]));
  return { db, businessId: access.business.id, userId: user.id, canGiveFeedback,
    snapshot: { counts, more, unavailable, checkedAt, canGiveFeedback, items: applyOwnerFeedback(snapshot.items, feedback, attentionFingerprint, Date.now()) } };
}

/** Membership itself, not access: a platform admin can open any business, but the pilot measures its owners' choices.
 * The detector RPCs check the same row in SQL; the other kinds are written here, so this is their check. */
async function isBusinessMember(businessId: string, userId: string) {
  const member = await readMembership(businessId, userId);
  if (member === null) throw new BriefingError(503);
  return member;
}

/** Keep legacy aggregate changes significant. A detector's object identity survives copy and severity changes. */
export function attentionFingerprint(item: Pick<AttentionItem,"title"|"detail"> & Partial<Pick<AttentionItem,"kind"|"id">>) {
  const value = item.kind && isDetector(item.kind) && item.id ? item.id : item.title + "\n" + item.detail;
  return createHash("md5").update(value).digest("hex");
}

/** The owner's own choices, latest first; a business's items are never read across owners. */
export async function readOwnerFeedback(businessId: string, userId: string, items: AttentionItem[]): Promise<FeedbackRow[]> {
  if (!items.length) return [];
  const { data, error } = await createServiceSupabase().from("latest_attention_feedback").select("source_id,state,fingerprint,snoozed_until,created_at")
    .eq("business_id", businessId).eq("user_id", userId).in("source_id", items.map(item => item.id));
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
  if (!await isBusinessMember(access.business.id, user.id)) throw new BriefingError(403);
  const snapshot = await readAttentionEvidence(db, { businessId: access.business.id, userId: user.id, slug: access.business.slug });
  const item = snapshot.items.find(candidate => candidate.id === sourceId);
  // Gone since the owner's page was read (resolved, or never this business's): nothing to record.
  if (!item) throw new BriefingError(409);
  const row = {
    business_id: access.business.id, user_id: user.id, source_id: item.id, kind: item.kind, state: feedback.state,
    reason: feedback.state === "dismissed" ? feedback.reason : null, fingerprint: attentionFingerprint(item),
    snoozed_until: feedback.state === "snoozed" ? new Date(Date.now() + SNOOZE_HOURS * 3600_000).toISOString() : null,
  };
  const service = createServiceSupabase();
  if (isDetector(item.kind)) {
    const saved = await service.rpc("record_detector_feedback", { p_business: row.business_id, p_user: row.user_id,
      p_revision: snapshot.revision, p_choice: row });
    if (saved.error) throw new BriefingError(503);
    if (saved.data !== true) throw new BriefingError(409);
  } else {
    const { error } = await service.from("business_attention_feedback").insert(row);
    if (error) throw new BriefingError(503);
  }
}
/** Internal source reader, shared with the authenticated route and scheduled monitor.
 * Callers establish the scope; every private source is also filtered by owner. */
export async function readAttentionEvidence(db: SupabaseClient, scope: EvidenceScope) {
  const businessId = scope.businessId, user = { id: scope.userId };
  const base = `/b/${encodeURIComponent(scope.slug)}`;
  const truncated: string[] = [];
  const sources: { name: string; read: () => Promise<AttentionItem[]> }[] = [
    { name: "Planet me hapa", read: async () => {
      const result = await db.from("business_operation_plans").select("id,title,state").eq("business_id", businessId).eq("user_id", user.id)
        .in("state", ["pending", "blocked"]).order("updated_at", { ascending: false }).limit(20);
      if (result.error) throw result.error;
      if (result.data?.length === 20) truncated.push("operation_plan");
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
      if (result.data?.length === 20) truncated.push("conversation");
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
      if (result.data?.length === 2) truncated.push("agent_draft");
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
  const [results, detectors] = await Promise.all([Promise.allSettled(sources.map(source => source.read())),
    readDetectors(db, scope).catch(() => null)]);
  const items = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
  const unavailable = results.flatMap((result, index) => result.status === "rejected" ? [sources[index].name] : []);
  const resolved: string[] = [];
  const counts: Partial<Record<Detector, number>> = {};
  const retain = (scope.previous ?? []).filter(item => truncated.includes(item.kind)).map(item => item.id);
  for (const run of detectors?.runs ?? []) {
    if (run.result) {
      items.push(...run.result.items);
      counts[run.kind] = run.result.count;
      retain.push(...run.result.retain);
      resolved.push(...run.result.resolved);
    } else unavailable.push(detectorLabels[run.kind]);
  }
  if (!detectors) unavailable.push("Cilësimet e ndjekjes");
  return { items, unavailable, counts, retain, resolved, revision: detectors?.revision ?? 0, runs: detectors?.runs ?? [],
    checkedAt: new Date(scope.now ?? Date.now()).toISOString() };
}

/** Candidate order for one check. SQL enforces the remaining daily quota across concurrent businesses
 * and rechecks feedback under its lock. The full evidence, including uncapped items, is checkpointed. */
export function noticeCandidates(items: AttentionItem[], previous: AttentionItem[], feedback: FeedbackRow[], now: number) {
  const prior = new Map(previous.map(item => [item.id, attentionFingerprint(item)]));
  return applyOwnerFeedback(items, feedback, attentionFingerprint, now)
    .filter(item => prior.get(item.id) !== attentionFingerprint(item))
    .sort((a,b) => Number(b.severity === "urgent") - Number(a.severity === "urgent"))
    .slice(0, ATTENTION_LIMIT).map(item => item.id);
}

/** Only items actually rendered on Home qualify. Revalidate visibility and tenant scope before recording. */
export async function recordShown(slug: string, ids: string[], request: Request) {
  const { businessId, userId, canGiveFeedback, snapshot } = await readVisibleAttention(slug, request);
  if (!canGiveFeedback) return;
  const selected = new Set(ids);
  const shown = snapshot.items.filter(item => isDetector(item.kind) && selected.has(item.id));
  if (!shown.length) return;
  const { error } = await createServiceSupabase().rpc("record_attention_impressions", {
    p_business: businessId, p_user: userId, p_items: shown.map(({ id, kind }) => ({ id, kind })),
  });
  if (error) throw new BriefingError(503);
}
