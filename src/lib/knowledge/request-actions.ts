"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ConfigurationError, saveConfiguration, type PreviewLine } from "@/lib/agent-configuration/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { checkKnowledgeWrites, writeCheckNotice } from "./write-check";
import { answerRequestChanges, answerScopes, type AnswerScope } from "./requests";

type Result = { error?: string; success?: string; review?: { lines: PreviewLine[]; notice: string } };

/**
 * Mëso Agjentin → Për shqyrtim → Pyetjet e klientëve: the owner's answer to one question, as the Assistant's
 * knowledge.answer_request does. Saved as knowledge, the text is first compared with the active knowledge; a conflict
 * or a duplicate is shown and saved only when the owner confirms. Answered, the waiting chats are written to.
 */
export async function answerKnowledgeQuestion(slug: string, input: { requestId: string; scope: string; answer?: string; title?: string; confirmed?: boolean }): Promise<Result> {
  let actor;
  try { actor = await manualCommandActor(slug); }
  catch (error) { return { error: (error as Error).message }; }
  if (!input || typeof input !== "object" || !answerScopes.includes(input.scope as AnswerScope)) return { error: "Zgjidh si përgjigjesh." };
  const scope = input.scope as AnswerScope;
  const answer = typeof input.answer === "string" ? input.answer.trim() : "";
  if (scope !== "dismiss" && (!answer || answer.length > 8000)) return { error: "Shkruaj përgjigjen (deri në 8000 karaktere)." };
  if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > 200)) return { error: "Titulli është shumë i gjatë." };
  const { data: request, error } = await createServiceSupabase().from("knowledge_requests").select("id,question,status")
    .eq("business_id", actor.business.id).eq("id", String(input.requestId)).maybeSingle();
  if (error) return { error: "Pyetja nuk u lexua. Provo përsëri." };
  if (!request || request.status !== "open") return { error: "Kjo pyetje është përgjigjur ose mbyllur ndërkohë. Rifresko faqen." };
  const changes = answerRequestChanges({ requestId: request.id, scope, answer, title: input.title, question: request.question }, randomUUID());
  if (scope === "business" && input.confirmed !== true) {
    const check = await checkKnowledgeWrites(actor.business.id, changes);
    if (check.status === "conflict" || check.status === "overlap") return { review: { lines: check.lines, notice: writeCheckNotice(check) ?? "" } };
  }
  try { await saveConfiguration(actor.business.id, actor.userId, changes, "owner"); }
  catch (failure) { return { error: failure instanceof ConfigurationError ? failure.message : "Përgjigja nuk u ruajt. Provo përsëri." }; }
  // The waiting chats were queued with the answer: the worker writes to them now.
  if (scope !== "dismiss") after(async () => (await import("@/lib/conversations/continue")).continueTransport());
  revalidatePath(`/b/${actor.business.slug}`, "layout");
  return { success: scope === "dismiss" ? "Pyetja u mbyll. Klientët që prisnin nuk marrin shkrim nga Agjenti."
    : scope === "business" ? "U ruajt si njohuri. Agjenti u shkruan klientëve që presin, nëse biseda e lejon ende."
    : "U ruajt vetëm për këta klientë. Agjenti u shkruan atyre, nëse biseda e lejon ende." };
}
