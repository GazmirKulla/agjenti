import type { AutoSuppression, InlineSuggestion, InlineSuggestionEvent } from "./inline-suggestion";

/**
 * The composer's requests for its ghost text, kept apart from React so they are tested on their own.
 * The stored suggestion for one state of a conversation (business, conversation, newest message) is read once even when
 * several mounts ask at the same time. A read, never a generation: the server answers from reply_suggestions with no model.
 * `auto`: with none stored, whether the server allows the composer to ask for one by itself (auto-suggestion.ts); false
 * when it could not be read.
 */
export type StoredRead = { suggestion: InlineSuggestion | null; auto: boolean };
const reads = new Map<string, Promise<StoredRead>>();
export function readStoredSuggestion(businessId: string, conversationId: string, latestMessageId: string): Promise<StoredRead> {
  const key = `${businessId}:${conversationId}:${latestMessageId}`;
  const current = reads.get(key);
  if (current) return current;
  const read = fetch(`/api/businesses/${businessId}/conversations/${conversationId}/suggestion`, { cache: "no-store" })
    .then(async (res): Promise<StoredRead> => {
      if (!res.ok) return { suggestion: null, auto: false };
      const json = (await res.json()) as { suggestion?: InlineSuggestion | null; auto?: unknown };
      return { suggestion: json.suggestion ?? null, auto: !json.suggestion && json.auto === true };
    })
    .catch((): StoredRead => ({ suggestion: null, auto: false }))
    .finally(() => reads.delete(key));
  reads.set(key, read);
  return read;
}

/** Measurement only, fire and forget: a suggestion that was not stored (no id) is not measured. */
export function recordSuggestionEvent(suggestion: InlineSuggestion, event: InlineSuggestionEvent) {
  if (!suggestion.id) return;
  void fetch(`/api/businesses/${suggestion.businessId}/conversations/${suggestion.conversationId}/suggestion/events`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suggestionId: suggestion.id, event }), keepalive: true,
  }).catch(() => undefined);
}

/** Measurement only: the automatic request was not sent, and why (a code; the message id, never its text). */
export function recordAutoSuppression(businessId: string, conversationId: string, basedOn: string, reason: AutoSuppression) {
  void fetch(`/api/businesses/${businessId}/conversations/${conversationId}/suggestion/events`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: "auto_suppressed", basedOn, reason }), keepalive: true,
  }).catch(() => undefined);
}

/**
 * Before a draft taken from a suggestion is queued: the server's freshness check, the same one that offers a stored
 * suggestion (newest message, no edits, recent). The conversation's valid suggestion now, null when none is valid,
 * undefined when the check could not be made. Not shared with other reads: it must be a fresh answer.
 */
export async function currentSuggestion(businessId: string, conversationId: string): Promise<InlineSuggestion | null | undefined> {
  try {
    const res = await fetch(`/api/businesses/${businessId}/conversations/${conversationId}/suggestion`, { cache: "no-store" });
    if (!res.ok) return undefined;
    return ((await res.json()) as { suggestion?: InlineSuggestion | null }).suggestion ?? null;
  } catch {
    return undefined;
  }
}
