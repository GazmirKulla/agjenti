import { createServiceSupabase } from "@/lib/supabase/service";
import { SUGGESTION_WINDOW_MS, suggestionOutcomes, summarizeOutcomes, type OutcomeSummary, type StoredMessage, type StoredSuggestion } from "./suggestion-outcomes";

const MAX_SUGGESTIONS = 2000;
const CONVERSATIONS_PER_READ = 50;
const MESSAGES_PER_READ = 1000;
const MAX_PAGES = 10;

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
      .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(MAX_SUGGESTIONS + 1);
    if (businessId) query = query.eq("business_id", businessId);
    const { data, error } = await query;
    if (error) return { available: false };
    const read = (data ?? []) as StoredSuggestion[];
    // Observed until: now, or, when a cap cut the read, where it stopped. Nothing after that point is counted, and a
    // window that reaches past it stays open (never a no-reply), so a suggestion that was not read can never be skipped.
    let horizon = Date.now();
    let truncated = read.length > MAX_SUGGESTIONS;
    if (truncated) horizon = Date.parse(read[MAX_SUGGESTIONS].created_at);
    const suggestions = read.slice(0, MAX_SUGGESTIONS);
    const conversations = [...new Set(suggestions.map(s => s.conversation_id))];
    const messages: StoredMessage[] = [];
    for (let i = 0; i < conversations.length; i += CONVERSATIONS_PER_READ) {
      const chunk = conversations.slice(i, i + CONVERSATIONS_PER_READ);
      // Paged in a fixed order (time, then id) so no message is skipped or read twice between pages.
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) {
          truncated = true;
          const last = messages.at(-1);
          if (last) horizon = Math.min(horizon, Date.parse(last.created_at));
          break;
        }
        // The business filter keeps the read inside one business; across businesses each message keeps its business_id,
        // and the rules count only messages of the suggestion's own business.
        let read = db.from("messages").select("business_id,conversation_id,direction,source,sent_via,delivery_status,body,created_at")
          .in("conversation_id", chunk).gte("created_at", since).order("created_at", { ascending: true }).order("id", { ascending: true })
          .range(page * MESSAGES_PER_READ, (page + 1) * MESSAGES_PER_READ - 1);
        if (businessId) read = read.eq("business_id", businessId);
        const result = await read;
        if (result.error) return { available: false };
        const rows = (result.data ?? []) as StoredMessage[];
        messages.push(...rows);
        if (rows.length < MESSAGES_PER_READ) break;
      }
    }
    const rows = suggestionOutcomes(suggestions, messages, horizon, SUGGESTION_WINDOW_MS);
    const businesses = [...new Set(rows.map(r => r.businessId))];
    return { available: true, truncated, summary: summarizeOutcomes(rows),
      byBusiness: businesses.map(id => ({ businessId: id, summary: summarizeOutcomes(rows.filter(r => r.businessId === id)) }))
        .sort((a, b) => b.summary.total - a.summary.total) };
  } catch {
    return { available: false };
  }
}
