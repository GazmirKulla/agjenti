import { createServiceSupabase } from "@/lib/supabase/service";

/** At most this many open questions are shown to the reply, newest first, so it can refer to one instead of asking again. */
export const OPEN_REQUEST_LIMIT = 20;

/**
 * The business's open questions for its owner, and which of them this conversation already waits on. null when they
 * cannot be read: the reply then cannot wait for the owner.
 */
export async function openKnowledgeRequests(businessId: string, conversationId: string | null) {
  try { return await readOpenRequests(businessId, conversationId); } catch { return null; }
}
async function readOpenRequests(businessId: string, conversationId: string | null) {
  const db = createServiceSupabase();
  const [open, waiting] = await Promise.all([
    db.from("knowledge_requests").select("id,question").eq("business_id", businessId).eq("status", "open")
      .order("created_at", { ascending: false }).limit(OPEN_REQUEST_LIMIT),
    conversationId
      ? db.from("knowledge_request_conversations").select("request_id,acknowledged_at").eq("business_id", businessId).eq("conversation_id", conversationId).eq("status", "waiting")
      : Promise.resolve({ data: [] as { request_id: string; acknowledged_at: string | null }[], error: null }),
  ]);
  if (open.error || waiting.error) return null;
  const here = new Set((waiting.data ?? []).map(row => row.request_id));
  const told = new Set((waiting.data ?? []).filter(row => row.acknowledged_at).map(row => row.request_id));
  return (open.data ?? []).map(row => ({ id: row.id as string, question: row.question as string, waitingHere: here.has(row.id), acknowledgedHere: told.has(row.id) }));
}

export type RecordedGap = { requestId: string; created: boolean; linkId: string };

/** The database's answer to a recorded gap; anything else is treated as not recorded. */
export function recordedGap(value: unknown): RecordedGap | null {
  if (!value || typeof value !== "object") return null;
  const { requestId, created, linkId } = value as Record<string, unknown>;
  return typeof requestId === "string" && typeof created === "boolean" && typeof linkId === "string" ? { requestId, created, linkId } : null;
}

/**
 * Tells the business's owners in the panel (Kreu, attention events) that a customer asked what the Agent does not
 * know, with a link to the conversation. One notice per question and conversation; never a message to the customer.
 * Returns false when the notice could not be stored.
 */
export async function notifyOwnersOfKnowledgeGap(businessId: string, conversationId: string, gap: { requestId: string; question: string; acknowledged: boolean; handoff: boolean; suspended: boolean }) {
  const db = createServiceSupabase();
  const [{ data: business, error: businessError }, { data: owners, error: ownersError }, { data: conversation }] = await Promise.all([
    db.from("businesses").select("slug").eq("id", businessId).maybeSingle(),
    db.from("business_users").select("user_id").eq("business_id", businessId).eq("role", "owner"),
    db.from("conversations").select("participant_display_name").eq("id", conversationId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (businessError || ownersError || !business?.slug) return false;
  if (!owners?.length) return true;
  const sourceId = `knowledge-gap:${gap.requestId}:${conversationId}`;
  const { data: existing, error: existingError } = await db.from("business_attention_events").select("user_id").eq("business_id", businessId).eq("source_id", sourceId);
  if (existingError) return false;
  const notified = new Set((existing ?? []).map(row => row.user_id));
  const who = conversation?.participant_display_name ? ` (${conversation.participant_display_name})` : "";
  const answer = "Përgjigju te Mëso Agjentin → Për shqyrtim ose te Asistenti: Agjenti i shkruan klientit vetë, nëse biseda e lejon ende (24 orë nga mesazhi i tij i fundit).";
  const detail = gap.handoff ? "Agjenti nuk e dinte dhe ia kaloi bisedën stafit. Përgjigju te biseda."
    : gap.acknowledged ? `Agjenti i tha klientit se do ta mësojë. ${answer}`
    : gap.suspended ? `Agjenti nuk i shkroi klientit për këtë pyetje dhe pret përgjigjen tënde. ${answer}`
    : `Agjenti iu përgjigj pjesës tjetër të mesazhit, por jo kësaj pyetjeje. ${answer}`;
  const rows = owners.filter(owner => !notified.has(owner.user_id)).map(owner => ({
    business_id: businessId, user_id: owner.user_id, source_id: sourceId,
    title: `Klienti${who} pyeti: ${gap.question}`.slice(0, 300), detail,
    href: gap.handoff ? `/b/${business.slug}/inbox/${conversationId}` : `/b/${business.slug}/agents/learn?tab=shqyrtim#pyetjet`,
  }));
  if (rows.length) {
    const { error } = await db.from("business_attention_events").insert(rows);
    if (error) return false;
  }
  await db.from("knowledge_requests").update({ notified_at: new Date().toISOString() }).eq("id", gap.requestId).eq("business_id", businessId).is("notified_at", null);
  return true;
}

/**
 * The chat passed the channel's 24-hour window before the Agent could answer: staff must write to that customer by
 * hand (Instagram lets staff answer for 7 days). One notice per question and chat. Returns false when not stored.
 */
export async function notifyOwnersOfLapsedWait(businessId: string, conversationId: string, requestId: string) {
  const db = createServiceSupabase();
  const [{ data: business, error: businessError }, { data: owners, error: ownersError }, { data: conversation }, { data: request, error: requestError }] = await Promise.all([
    db.from("businesses").select("slug").eq("id", businessId).maybeSingle(),
    db.from("business_users").select("user_id").eq("business_id", businessId).eq("role", "owner"),
    db.from("conversations").select("participant_display_name,channel").eq("id", conversationId).eq("business_id", businessId).maybeSingle(),
    db.from("knowledge_requests").select("question").eq("id", requestId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (businessError || ownersError || requestError || !business?.slug || !request) return false;
  if (!owners?.length) return true;
  const sourceId = `knowledge-lapsed:${requestId}:${conversationId}`;
  const { data: existing, error: existingError } = await db.from("business_attention_events").select("user_id").eq("business_id", businessId).eq("source_id", sourceId);
  if (existingError) return false;
  const notified = new Set((existing ?? []).map(row => row.user_id));
  const who = conversation?.participant_display_name ?? "Një klient";
  const rows = owners.filter(owner => !notified.has(owner.user_id)).map(owner => ({
    business_id: businessId, user_id: owner.user_id, source_id: sourceId,
    title: `${who} nuk mori përgjigje për: ${request.question}`.slice(0, 300),
    detail: conversation?.channel === "instagram"
      ? "Kaluan 24 orë nga mesazhi i fundit i klientit, ndaj Agjenti nuk mund t'i shkruajë më. Shkruaji ti nga biseda: Instagram ta lejon deri në 7 ditë."
      : "Kaluan 24 orë nga mesazhi i fundit i klientit, ndaj Agjenti nuk mund t'i shkruajë më. Shkruaji nga biseda nëse kanali ta lejon.",
    href: `/b/${business.slug}/inbox/${conversationId}`,
  }));
  if (rows.length) {
    const { error } = await db.from("business_attention_events").insert(rows);
    if (error) return false;
  }
  return true;
}
