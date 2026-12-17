import { createServiceSupabase } from "@/lib/supabase/service";
import { SUGGESTION_WINDOW_MS, suggestionOutcomes, summarizeOutcomes, type OutcomeSummary, type StoredMessage, type StoredSuggestion } from "./suggestion-outcomes";

const MAX_SUGGESTIONS = 2000;
const CONVERSATIONS_PER_READ = 50;
const MESSAGES_PER_READ = 5000;

export type SuggestionOutcomeReport = { available: true; summary: OutcomeSummary; byBusiness: { businessId: string; summary: OutcomeSummary }[]; truncated: boolean }
  | { available: false };

/**
 * Agent Health: what followed each reply suggestion in the period (suggestion-outcomes.ts). Read-only, two kinds of
 * reads (the suggestions, then those conversations' messages from the period's start to the window's end), no model.
 * Message text is compared on the server and never returned. `truncated` when a cap was reached: the figures then
 * cover part of the period.
 */
export async function loadSuggestionOutcomes(days: number, businessId: string | null): Promise<SuggestionOutcomeReport> {
  try {
    const db = createServiceSupabase();
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    let query = db.from("reply_suggestions").select("id,business_id,conversation_id,reply,created_at").gte("created_at", since)
      .order("created_at", { ascending: true }).limit(MAX_SUGGESTIONS);
    if (businessId) query = query.eq("business_id", businessId);
    const { data, error } = await query;
    if (error) return { available: false };
    const suggestions = (data ?? []) as StoredSuggestion[];
    let truncated = suggestions.length >= MAX_SUGGESTIONS;
    const conversations = [...new Set(suggestions.map(s => s.conversation_id))];
    const messages: StoredMessage[] = [];
    for (let i = 0; i < conversations.length; i += CONVERSATIONS_PER_READ) {
      const chunk = conversations.slice(i, i + CONVERSATIONS_PER_READ);
      // The conversation ids come from this business's suggestions; the business filter keeps the read inside it as well.
      let read = db.from("messages").select("conversation_id,direction,source,sent_via,delivery_status,body,created_at")
        .in("conversation_id", chunk).gte("created_at", since).order("created_at", { ascending: true }).limit(MESSAGES_PER_READ);
      if (businessId) read = read.eq("business_id", businessId);
      const result = await read;
      if (result.error) return { available: false };
      if ((result.data ?? []).length >= MESSAGES_PER_READ) truncated = true;
      messages.push(...(result.data ?? []) as StoredMessage[]);
    }
    const rows = suggestionOutcomes(suggestions, messages, SUGGESTION_WINDOW_MS);
    const businesses = [...new Set(rows.map(r => r.businessId))];
    return { available: true, truncated, summary: summarizeOutcomes(rows),
      byBusiness: businesses.map(id => ({ businessId: id, summary: summarizeOutcomes(rows.filter(r => r.businessId === id)) }))
        .sort((a, b) => b.summary.total - a.summary.total) };
  } catch {
    return { available: false };
  }
}
