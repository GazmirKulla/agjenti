"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ConfigurationError, saveConfiguration, type PreviewLine } from "@/lib/agent-configuration/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { checkKnowledgeWrites, writeCheckNotice } from "./write-check";
import { answerRequestChanges, type AnsweredChat, type AnswerScope } from "./requests";

type Result = { error?: string; review?: { lines: PreviewLine[]; notice: string };
  done?: { scope: AnswerScope; chats: AnsweredChat[]; answer: string } };

/**
 * The owner's answer to one question, from Kreu, the conversation or Mëso Agjentin (the Assistant's
 * knowledge.answer_request does the same). By default it is only for the customers who asked; saved as knowledge it is
 * first compared with the active knowledge, and a conflict or duplicate is shown and saved only when confirmed.
 */
export async function answerKnowledgeQuestion(slug: string, input: { requestId: string; answer?: string; saveAsKnowledge?: boolean; dismiss?: boolean; confirmed?: boolean }): Promise<Result> {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  if (!input || typeof input !== "object") return { error: "Kërkesa nuk është e vlefshme." };
  const scope: AnswerScope = input.dismiss === true ? "dismiss" : input.saveAsKnowledge === true ? "business" : "customer";
  const answer = typeof input.answer === "string" ? input.answer.trim() : "";
  if (scope !== "dismiss" && (!answer || answer.length > 8000)) return { error: "Shkruaj përgjigjen (deri në 8000 karaktere)." };
  const db = createServiceSupabase();
  const [{ data: request, error }, { data: links, error: linkError }] = await Promise.all([
    db.from("knowledge_requests").select("id,question,status").eq("business_id", actor.business.id).eq("id", String(input.requestId)).maybeSingle(),
    db.from("knowledge_request_conversations").select("conversation_id,conversations!inner(participant_display_name,channel,last_inbound_at)")
      .eq("business_id", actor.business.id).eq("request_id", String(input.requestId)).eq("status", "waiting"),
  ]);
  if (error || linkError) return { error: "Pyetja nuk u lexua. Provo përsëri." };
  if (!request || request.status !== "open") return { error: "Kjo pyetje është përgjigjur ose mbyllur ndërkohë. Rifresko faqen." };
  const changes = answerRequestChanges({ requestId: request.id, scope, answer, question: request.question }, randomUUID());
  if (scope === "business" && input.confirmed !== true) {
    const check = await checkKnowledgeWrites(actor.business.id, changes);
    if (check.status === "conflict" || check.status === "overlap") return { review: { lines: check.lines, notice: writeCheckNotice(check) ?? "" } };
  }
  try { await saveConfiguration(actor.business.id, actor.userId, changes, "owner"); }
  catch (failure) { return { error: failure instanceof ConfigurationError ? failure.message : "Përgjigja nuk u ruajt. Provo përsëri." }; }
  // The same rule the database applied when it queued the replies: Instagram/WhatsApp within 24 hours.
  const now = Date.now();
  const chats = (links ?? []).map(link => {
    const c = link.conversations as unknown as { participant_display_name: string | null; channel: string; last_inbound_at: string | null };
    const written = scope !== "dismiss" && (c.channel === "instagram" || c.channel === "whatsapp") && Boolean(c.last_inbound_at) && Date.parse(c.last_inbound_at!) > now - 24 * 3600_000;
    return { conversationId: link.conversation_id, name: c.participant_display_name, written };
  });
  if (chats.some(chat => chat.written)) after(async () => (await import("@/lib/conversations/continue")).continueTransport());
  // Phase 6: a recommendation that waited on this question is prepared again, with this owner's access, after the
  // response. The database already marked it ready with the answer; if this does not run, Aktiviteti resumes it later.
  if (scope === "business") after(async () => { await (await import("@/lib/business-assistant/action-continuations-service")).resumeContinuations(actor.business.slug).catch(() => undefined); });
  revalidatePath(`/b/${actor.business.slug}`, "layout");
  return { done: { scope, chats, answer } };
}
