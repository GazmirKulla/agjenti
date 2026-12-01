import { createServiceSupabase } from "@/lib/supabase/service";
import type { ConfigurationRequest } from "@/lib/agent-configuration/service";

/** How the owner answers a question customers asked: as knowledge for everyone, only for the customers who asked, or not at all. */
export type AnswerScope = "business" | "customer" | "dismiss";
export const answerScopes: readonly AnswerScope[] = ["business", "customer", "dismiss"];

export type OpenKnowledgeRequest = { id: string; question: string; createdAt: string; waiting: number;
  conversations: { id: string; name: string | null }[] };

/** The business's open questions for its owner, newest first, with the chats that wait on each (a few names). */
export async function listOpenKnowledgeRequests(businessId: string, limit = 20): Promise<OpenKnowledgeRequest[]> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("knowledge_requests").select("id,question,created_at")
    .eq("business_id", businessId).eq("status", "open").order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error("knowledge_requests_unavailable");
  if (!data?.length) return [];
  const { data: links, error: linkError } = await db.from("knowledge_request_conversations")
    .select("request_id,conversation_id,conversations!inner(participant_display_name)")
    .eq("business_id", businessId).eq("status", "waiting").in("request_id", data.map(row => row.id));
  if (linkError) throw new Error("knowledge_requests_unavailable");
  return data.map(row => {
    const waiting = (links ?? []).filter(link => link.request_id === row.id);
    return { id: row.id, question: row.question, createdAt: row.created_at, waiting: waiting.length,
      conversations: waiting.slice(0, 5).map(link => ({ id: link.conversation_id as string,
        name: (link.conversations as unknown as { participant_display_name: string | null } | null)?.participant_display_name ?? null })) };
  });
}

/**
 * The configuration parts of one answer. As business knowledge the answer is saved as a new knowledge entry (id
 * knowledgeId, title given or the question) in the same versioned change that closes the question.
 */
export function answerRequestChanges(input: { requestId: string; scope: AnswerScope; answer?: string; title?: string; question: string }, knowledgeId: string): ConfigurationRequest[] {
  if (input.scope === "dismiss") return [{ type: "knowledge_request.answer", id: input.requestId, scope: "dismiss" }];
  const answer = (input.answer ?? "").trim();
  if (input.scope === "customer") return [{ type: "knowledge_request.answer", id: input.requestId, scope: "customer", answer }];
  return [
    { type: "knowledge.save", newId: knowledgeId, title: (input.title ?? "").trim() || input.question, body: answer, is_active: true, intent_key: null },
    { type: "knowledge_request.answer", id: input.requestId, scope: "business", answer, knowledge: knowledgeId },
  ];
}
