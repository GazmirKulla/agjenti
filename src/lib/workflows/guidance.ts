import { type ConversationStatePayload } from "./state";

/** Who wrote a business message other than the agent's own reply: a person of the business, a campaign, or the
 * automatic offer-preferences message. Data the models read, never text inside the message. */
export type MessageAuthor = "staff" | "campaign" | "offer_preferences";
/** at: when the message was written (ms), so the turn can tell which earlier messages belong to the current request. */
export type ConversationMessage = { role: "user" | "assistant"; content: string; at?: number; author?: MessageAuthor };
/** What a model reads of one history entry: who wrote it and what it says (no timestamps or process markers). */
export const forModel = (m: { role: "user" | "assistant"; content: string; author?: MessageAuthor }, max = 6000) =>
  ({ role: m.role, content: m.content.slice(0, max), ...(m.author ? { author: m.author } : {}) });
export function recentConversation(state?: ConversationStatePayload | null): ConversationMessage[] {
  return (state?.recentMessages ?? []).filter(m => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-10).map(m => ({ role: m.role, content: m.content.slice(0, 1200) }));
}
export function rememberTurn(before: ConversationStatePayload | null | undefined, next: ConversationStatePayload, message: string, reply: string) {
  next.recentMessages = [...recentConversation(before), {role:"user" as const,content:message.slice(0,1200)}, {role:"assistant" as const,content:reply.slice(0,1200)}].slice(-10);
}
