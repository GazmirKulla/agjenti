/**
 * Operation conversation.reply: the owner asks the Assistant to answer a customer. The Assistant drafts the message,
 * the owner reads it on the confirmation card and sends it there; on confirmation it leaves through the same send as
 * the owner's own message in the Inbox (enqueue_transport_operation), with its window rule and, as there, the customer
 * agent paused in that conversation. The operation's receipt (business_operation_receipts, operation
 * conversation.reply) is what records that the Assistant sent it.
 */
import { createHash } from "node:crypto";
import { after } from "next/server";
import { continueTransport } from "@/lib/conversations/continue";
import { createServiceSupabase } from "@/lib/supabase/service";
import { OperationError } from "./error";

export const REPLY_CHARS = 2000;
const WINDOW_HOURS = { instagram: 24 * 7, whatsapp: 24 } as const;

/** The message to send: plain text, trimmed, 1 to 2000 characters. */
export function replyText(input: Record<string, unknown>): string {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new OperationError("Shkruaj mesazhin që do t'i dërgohet klientit.", "invalid_input");
  if (text.length > REPLY_CHARS) throw new OperationError(`Mesazhi është më i gjatë se ${REPLY_CHARS} shkronja. Shkurtoje.`, "invalid_input");
  return text;
}

/** Whether the channel still lets the business write: as the send itself checks (Instagram 7 days, WhatsApp 24 hours). */
export function replyWindowOpen(channel: unknown, lastInboundAt: unknown, now = Date.now()): boolean {
  const hours = channel === "instagram" || channel === "whatsapp" ? WINDOW_HOURS[channel] : null;
  const last = typeof lastInboundAt === "string" ? Date.parse(lastInboundAt) : NaN;
  return hours !== null && Number.isFinite(last) && last > now - hours * 3_600_000;
}

const channelName = (channel: unknown) => channel === "whatsapp" ? "WhatsApp" : "Instagram";
export const replySubject = (row: Record<string, unknown>) =>
  String(row.participant_display_name || (row.participant_username ? `@${String(row.participant_username)}` : "") || "Klient pa emër");

/** The conversation the reply goes to, as stored now; refused when it cannot be sent there. */
export async function readReplyConversation(businessId: string, input: Record<string, unknown>) {
  replyText(input);
  const id = input.conversationId;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new OperationError("Gjej fillimisht bisedën e klientit.", "invalid_input");
  const read = await createServiceSupabase().from("conversations")
    .select("id,channel,last_inbound_at,participant_display_name,participant_username,status")
    .eq("business_id", businessId).eq("id", id).maybeSingle();
  if (read.error) throw new OperationError("Biseda nuk u lexua. Provo përsëri.");
  if (!read.data) throw new OperationError("Biseda nuk u gjet në këtë biznes.", "invalid_input");
  const row = read.data as Record<string, unknown>;
  if (!replyWindowOpen(row.channel, row.last_inbound_at))
    throw new OperationError(`${channelName(row.channel)} nuk lejon më mesazh te kjo bisedë: klienti nuk ka shkruar ${row.channel === "whatsapp" ? "në 24 orët e fundit" : "në 7 ditët e fundit"}. Mesazhi mund të dërgohet kur klienti të shkruajë sërish.`, "check_failed");
  return { snapshot: { conversationId: row.id, channel: row.channel, last_inbound_at: row.last_inbound_at }, subject: replySubject(row) };
}

/** What the owner sees before sending: to whom, where, and the message itself. */
export function replyPreview(subject: string, snapshot: Record<string, unknown>, input: Record<string, unknown>) {
  return {
    title: "Dërgo mesazh klientit", subject,
    fields: [{ label: `Mesazhi në ${channelName(snapshot.channel)}`, before: "—", after: replyText(input) }],
    notice: "Dërgohet te klienti kur e konfirmon, si mesazh i biznesit. Si kur shkruan vetë te biseda, Agjenti ndalet te kjo bisedë; e rinis prej saj.",
  };
}

/** Sends the confirmed message through the Inbox's send, once per confirmation (the request id is the receipt's). */
export async function sendAssistantReply(businessId: string, userId: string, requestId: string, input: Record<string, unknown>) {
  const text = replyText(input), conversationId = String(input.conversationId);
  const { error } = await createServiceSupabase().rpc("enqueue_transport_operation", {
    p_business: businessId, p_user: userId, p_request: requestId, p_kind: "staff", p_scope: conversationId, p_sequence: null,
    p_fingerprint: createHash("sha256").update(JSON.stringify({ conversationId, text })).digest("hex"), p_payload: { body: text },
  });
  if (error) {
    const closed = /transport_window_closed/.test(error.message);
    throw new OperationError(closed ? "Afati për t'i shkruar këtij klienti mbaroi. Mesazhi nuk u dërgua." : "Mesazhi nuk u pranua për dërgim. Kontrollo bisedën.", closed ? "check_failed" : "stale");
  }
  try { after(() => continueTransport()); } catch { void continueTransport(); }
  return { message: "Mesazhi u nis te klienti. Agjenti u ndal te kjo bisedë.", path: `inbox/${conversationId}` };
}
