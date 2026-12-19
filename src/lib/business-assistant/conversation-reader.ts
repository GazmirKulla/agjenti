/**
 * One conversation's latest messages, for the Assistant to say what a customer asks or said (reader conversation_detail).
 * Read for the requesting business only, by the id a conversation search returned: who the chat is with (name or
 * @username, channel, status) and its newest messages, oldest first. Nothing is written and no model is called.
 *
 * Evidence classes stay apart: the conversation record (verified), the customer's own words (customer_declared, as a
 * quote the planner shows only through its marker) and what the business sent, by its people or by the agent (verified:
 * the stored message). Deleted messages are left out; media is said by its kind only, never by its caption or address.
 */
import { createServiceSupabase } from "@/lib/supabase/service";
import { albanianDate } from "@/lib/dates/albanian-date";
import type { Fact, ReaderOutput } from "./readers";

/** The newest messages read: enough for what a customer asks now, within the turn's evidence budget. */
export const CONVERSATION_MESSAGES = 20;
/** Characters of one message kept: a customer quote is shown whole up to this, longer ones end in "…". */
const MESSAGE_CHARS = 280;
const FROM = { customer: "klienti", staff: "biznesi", agent: "agjenti" } as const;

type Scope = { businessId: string; slug: string };
type ConversationRow = { id: string; participant_display_name: string | null; participant_username: string | null; channel: string | null; status: string | null;
  last_message_at: string | null; customer_id: string | null };
type MessageRow = { id: string; source: string; body: string | null; media: unknown; customer_deleted_at: string | null; created_at: string };

const cut = (text: string) => text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS - 1)}…` : text;
/** The kinds of what was sent without text (photo, share, audio …): codes only, never a caption or a link. */
function mediaKinds(media: unknown): string[] {
  if (!Array.isArray(media)) return [];
  return [...new Set(media.map(m => m && typeof m === "object" ? (m as { kind?: unknown; type?: unknown }).kind ?? (m as { type?: unknown }).type : null)
    .filter((k): k is string => typeof k === "string" && /^[a-z_]{1,20}$/.test(k)))];
}
/** How the chat is named, as the Inbox names it: the account's name, else its @username. */
export const conversationName = (row: Pick<ConversationRow, "participant_display_name" | "participant_username">) =>
  row.participant_display_name?.trim() || (row.participant_username?.trim() ? `@${row.participant_username.trim()}` : "Klient pa emër");

/** The facts of one conversation's newest messages, oldest first (pure: the rows as read, newest first). */
export function conversationFacts(slug: string, conversation: ConversationRow, newestFirst: readonly MessageRow[], more: boolean): Fact[] {
  const name = conversationName(conversation);
  const cite = { type: "conversation" as const, id: conversation.id, label: `Biseda · ${name}`.slice(0, 60), href: `/b/${encodeURIComponent(slug)}/inbox/${conversation.id}` };
  const kept = [...newestFirst].reverse().filter(row => !row.customer_deleted_at && row.source in FROM);
  const facts: Fact[] = [{ class: "verified", standing: "current", at: conversation.last_message_at, cite,
    values: { conversation: name, ...(conversation.participant_username ? { username: `@${conversation.participant_username}` } : {}), channel: conversation.channel,
      status: conversation.status, lastMessage: albanianDate(conversation.last_message_at), savedCustomer: Boolean(conversation.customer_id),
      messagesRead: kept.length, ...(more ? { olderMessagesNotRead: true } : {}) } }];
  for (const row of kept) {
    const from = FROM[row.source as keyof typeof FROM];
    const body = row.body?.trim() ? cut(row.body.trim()) : null;
    const media = mediaKinds(row.media);
    if (!body && !media.length) continue;
    const values = { from, ...(media.length ? { sent: media } : {}) };
    // The customer's words are theirs: a quote the server shows in quotation marks; what the business sent is its record.
    if (from === "klienti") facts.push({ class: "customer_declared", standing: "current", at: row.created_at, cite, values, ...(body ? { quote: body } : {}) });
    else facts.push({ class: "verified", standing: "current", at: row.created_at, cite, values, ...(body ? { text: body } : {}) });
  }
  return facts;
}

export async function readConversationDetail(scope: Scope, conversationId: string): Promise<ReaderOutput> {
  const db = createServiceSupabase();
  const found = await db.from("conversations").select("id,participant_display_name,participant_username,channel,status,last_message_at,customer_id")
    .eq("business_id", scope.businessId).eq("id", conversationId).maybeSingle();
  if (found.error) throw new Error("reader_unavailable");
  const conversation = found.data as ConversationRow | null;
  if (!conversation) return { status: "not_found", complete: false, facts: [] };
  const messages = await db.from("messages").select("id,source,body,media,customer_deleted_at,created_at")
    .eq("business_id", scope.businessId).eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(CONVERSATION_MESSAGES + 1);
  if (messages.error) throw new Error("reader_unavailable");
  const rows = (messages.data ?? []) as MessageRow[];
  const more = rows.length > CONVERSATION_MESSAGES;
  const facts = conversationFacts(scope.slug, conversation, rows.slice(0, CONVERSATION_MESSAGES), more);
  // Only the conversation's own fact: nothing was written in it yet (or only deleted messages).
  if (facts.length === 1) return { status: "empty", complete: !more, facts };
  return { status: "read", complete: !more, ...(more ? { reason: `older_messages_not_read:${CONVERSATION_MESSAGES}` } : {}), facts };
}
