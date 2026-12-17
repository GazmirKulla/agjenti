import { createServiceSupabase } from "@/lib/supabase/service";
import { DELIVERED_STATUSES, isOwnerReply, replyChannel, type ReplyChannel } from "@/lib/conversations/owner-reply";

/**
 * Owner messages that may answer a customer's open question: the owner's own delivered messages in a waiting chat,
 * written after the customer asked (from Agjenti.app or from the Instagram/WhatsApp app). Only a candidate: being
 * after the question says nothing about whether it answers it, so it is shown to the owner, who decides (use it as the
 * answer, or not). Finding a candidate changes nothing: the question stays open and the chat keeps waiting.
 * Record fields and time only; no model, nothing read from the text.
 */
export type AnswerCandidate = { messageId: string; conversationId: string; body: string; sentAt: string; channel: ReplyChannel };
/** A waiting chat: where the customer asked and when (the question's anchor message, else when the link was made). */
export type WaitingAnchor = { conversationId: string; askedAt: string };

/** Newest first, a few per chat: the owner sees the latest, not the whole thread. */
export const CANDIDATES_PER_CHAT = 2;
const READ_LIMIT = 200;

type Row = { id: string; conversation_id: string; direction: string; source: string; sent_via: string | null; delivery_status: string | null; body: string | null; created_at: string };

/** Pure: the candidates of one chat from its messages (any order), newest first. */
export function candidatesOf(anchor: WaitingAnchor, rows: readonly Row[]): AnswerCandidate[] {
  const asked = Date.parse(anchor.askedAt);
  return rows.filter(row => row.conversation_id === anchor.conversationId && isOwnerReply(row) && Boolean(row.body?.trim()) && Date.parse(row.created_at) >= asked)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
    .slice(0, CANDIDATES_PER_CHAT)
    .map(row => ({ messageId: row.id, conversationId: row.conversation_id, body: row.body!.trim(), sentAt: row.created_at, channel: replyChannel(row) }));
}

/** Pure: whether the owner wrote to this chat after the question at all (text or not): the Agent then does not write. */
export const ownerWroteAfter = (anchor: WaitingAnchor, rows: readonly Row[]) =>
  rows.some(row => row.conversation_id === anchor.conversationId && isOwnerReply(row) && Date.parse(row.created_at) >= Date.parse(anchor.askedAt));

/** The owner's messages after the earliest question in these chats, one read, inside the business. */
export async function ownerMessagesAfter(businessId: string, anchors: readonly WaitingAnchor[]): Promise<Row[]> {
  if (!anchors.length) return [];
  const since = new Date(Math.min(...anchors.map(a => Date.parse(a.askedAt)))).toISOString();
  const { data, error } = await createServiceSupabase().from("messages")
    .select("id,conversation_id,direction,source,sent_via,delivery_status,body,created_at")
    .eq("business_id", businessId).in("conversation_id", [...new Set(anchors.map(a => a.conversationId))])
    .eq("direction", "outbound").eq("source", "staff").in("delivery_status", [...DELIVERED_STATUSES]).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(READ_LIMIT);
  if (error) throw new Error("answer_candidates_unavailable");
  return (data ?? []) as Row[];
}

/**
 * The chosen candidate, checked again on the server when the owner answers with it: a message of this business, the
 * owner's own and delivered, in a chat that still waits on this open question, written after the customer asked.
 * Null when any of that no longer holds (the client's choice is never trusted).
 */
export async function verifiedCandidate(businessId: string, requestId: string, messageId: string): Promise<AnswerCandidate | null> {
  const db = createServiceSupabase();
  const { data: message, error } = await db.from("messages").select("id,conversation_id,direction,source,sent_via,delivery_status,body,created_at")
    .eq("business_id", businessId).eq("id", messageId).maybeSingle();
  if (error) throw new Error("answer_candidates_unavailable");
  if (!message) return null;
  const { data: links, error: linkError } = await db.from("knowledge_request_conversations").select("created_at,message:messages(created_at)")
    .eq("business_id", businessId).eq("request_id", requestId).eq("conversation_id", message.conversation_id).eq("status", "waiting");
  if (linkError) throw new Error("answer_candidates_unavailable");
  const anchors = ((links ?? []) as unknown as { created_at: string; message: { created_at: string } | null }[])
    .map(link => ({ conversationId: message.conversation_id as string, askedAt: link.message?.created_at ?? link.created_at }));
  // Any waiting link of this question in the message's chat whose question came before the message.
  const match = anchors.map(anchor => candidatesOf(anchor, [message as Row]).at(0)).find(Boolean);
  return match ?? null;
}
