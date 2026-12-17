import { createServiceSupabase } from "@/lib/supabase/service";
import type { ConfigurationRequest } from "@/lib/agent-configuration/service";
import type { KnowledgeSource } from "./context";
import { candidatesOf, ownerMessagesAfter, type AnswerCandidate } from "./answer-candidates";

/** How the owner answers a question customers asked: as knowledge for everyone, only for the customers who asked, or not at all. */
export type AnswerScope = "business" | "customer" | "dismiss";
export const answerScopes: readonly AnswerScope[] = ["business", "customer", "dismiss"];

/** What became of each customer who waited: written to by the Agent, or past the 24 hours (staff write by hand). */
export type AnsweredChat = { conversationId: string; name: string | null; written: boolean;
  /** The owner already wrote to this customer after the question: the Agent does not write again (begin_knowledge_resume). */
  ownerWrote?: boolean };

/** A chat that waits on a question: who, their own words, when, and until when the Agent may still write to them. */
export type WaitingChat = { conversationId: string; name: string | null; customerWords: string | null; askedAt: string;
  /** End of the channel's 24-hour window from the customer's last message; null where the Agent cannot write (a test chat). */
  deadline: string | null };
export type OpenKnowledgeRequest = { id: string; question: string; createdAt: string; waiting: number; conversations: WaitingChat[];
  /** Only when asked for: the owner's messages after the question in its waiting chats, for the owner to decide on. */
  candidates?: AnswerCandidate[] };

type LinkRow = { request_id: string; conversation_id: string; created_at: string;
  conversations: { participant_display_name: string | null; channel: string; last_inbound_at: string | null } | null;
  message: { body: string | null; created_at: string } | null };

const chatOf = (link: LinkRow): WaitingChat => {
  const c = link.conversations;
  const reachable = c && (c.channel === "instagram" || c.channel === "whatsapp") && c.last_inbound_at;
  return { conversationId: link.conversation_id, name: c?.participant_display_name ?? null, customerWords: link.message?.body ?? null,
    askedAt: link.message?.created_at ?? link.created_at, deadline: reachable ? new Date(Date.parse(c.last_inbound_at!) + 24 * 3600_000).toISOString() : null };
};
const linkColumns = "request_id,conversation_id,created_at,conversations!inner(participant_display_name,channel,last_inbound_at),message:messages(body,created_at)";

/** The business's open questions for its owner, newest first, with the chats that wait on each. */
export async function listOpenKnowledgeRequests(businessId: string, limit = 20, options: { candidates?: boolean } = {}): Promise<OpenKnowledgeRequest[]> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("knowledge_requests").select("id,question,created_at")
    .eq("business_id", businessId).eq("status", "open").order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error("knowledge_requests_unavailable");
  if (!data?.length) return [];
  const { data: links, error: linkError } = await db.from("knowledge_request_conversations").select(linkColumns)
    .eq("business_id", businessId).eq("status", "waiting").in("request_id", data.map(row => row.id)).order("created_at");
  if (linkError) throw new Error("knowledge_requests_unavailable");
  const all = (links ?? []) as unknown as LinkRow[];
  const owner = options.candidates ? await ownerMessagesAfter(businessId, all.map(link => ({ conversationId: link.conversation_id, askedAt: chatOf(link).askedAt }))) : null;
  return data.map(row => {
    const waiting = all.filter(link => link.request_id === row.id).map(chatOf);
    return { id: row.id, question: row.question, createdAt: row.created_at, waiting: waiting.length, conversations: waiting,
      ...(owner ? { candidates: waiting.flatMap(chat => candidatesOf(chat, owner)) } : {}) };
  });
}

/** The questions a chat waits on (open requests only), for the conversation view. */
export async function waitingInConversation(businessId: string, conversationId: string, options: { candidates?: boolean } = {}): Promise<{ id: string; question: string; chat: WaitingChat; candidates?: AnswerCandidate[] }[]> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("knowledge_request_conversations").select(`${linkColumns},knowledge_requests!inner(question,status)`)
    .eq("business_id", businessId).eq("conversation_id", conversationId).eq("status", "waiting").eq("knowledge_requests.status", "open").order("created_at");
  if (error) throw new Error("knowledge_requests_unavailable");
  const waits = ((data ?? []) as unknown as (LinkRow & { knowledge_requests: { question: string } })[])
    .map(link => ({ id: link.request_id, question: link.knowledge_requests.question, chat: chatOf(link) }));
  if (!options.candidates || !waits.length) return waits;
  const owner = await ownerMessagesAfter(businessId, waits.map(wait => wait.chat));
  return waits.map(wait => ({ ...wait, candidates: candidatesOf(wait.chat, owner) }));
}

/** Which chats wait on the owner, with their deadline, for the conversation list. */
export async function waitingConversations(businessId: string): Promise<Map<string, string | null>> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("knowledge_request_conversations").select(`${linkColumns},knowledge_requests!inner(status)`)
    .eq("business_id", businessId).eq("status", "waiting").eq("knowledge_requests.status", "open").limit(200);
  if (error) throw new Error("knowledge_requests_unavailable");
  return new Map(((data ?? []) as unknown as LinkRow[]).map(link => [link.conversation_id, chatOf(link).deadline]));
}

/**
 * The configuration parts of one answer. As business knowledge the answer is saved as a new knowledge entry (id
 * knowledgeId, title given or the question) in the same versioned change that closes the question.
 */
export function answerRequestChanges(input: { requestId: string; scope: AnswerScope; answer?: string; title?: string; question: string; source?: KnowledgeSource }, knowledgeId: string): ConfigurationRequest[] {
  if (input.scope === "dismiss") return [{ type: "knowledge_request.answer", id: input.requestId, scope: "dismiss" }];
  const answer = (input.answer ?? "").trim();
  if (input.scope === "customer") return [{ type: "knowledge_request.answer", id: input.requestId, scope: "customer", answer }];
  return [
    { type: "knowledge.save", newId: knowledgeId, title: (input.title ?? "").trim() || input.question, body: answer, is_active: true, intent_key: null,
      ...(input.source ? { source: input.source } : {}) },
    { type: "knowledge_request.answer", id: input.requestId, scope: "business", answer, knowledge: knowledgeId },
  ];
}
