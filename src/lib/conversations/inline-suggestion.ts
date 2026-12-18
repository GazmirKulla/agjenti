/**
 * The Agent's reply suggestion shown inside the Inbox composer as ghost text (Assisted Intelligence: the owner decides).
 * Pure rules, shared by the composer (web) and the routes, so every decision here is tested without a browser:
 * - which part of the suggestion is shown after what the owner typed (a text continuation, never a reading of meaning);
 * - which key accepts or dismisses it, and when a key stays the owner's own character;
 * - when a stored suggestion still answers the conversation as it is now.
 * Nothing here sends, creates or changes anything: accepting only puts the text into the editable message box.
 */

/** A suggestion as the composer holds it: which conversation it belongs to and the newest message it read. */
export type InlineSuggestion = {
  /** reply_suggestions.id; null when the suggestion could not be stored (it is then shown but not measured). */
  id: string | null;
  businessId: string;
  conversationId: string;
  /** The newest message the suggestion read; any newer message makes it stale. */
  basedOn: string | null;
  /** The draft; may be empty when the Agent's output is only an action or an unanswered question. */
  reply: string;
  /** The next action the suggestion proposed (its kind; the reason and quote are shown when it was just asked for). */
  action?: "order" | "booking" | "customer" | null;
  /** The suggestion found a question the business's sources do not answer. */
  unanswered?: boolean;
};

/** The owner's interactions the server records (capability customer.reply_suggestion_use); none is a verdict on the text. */
export const INLINE_SUGGESTION_EVENTS = ["displayed", "accepted", "dismissed"] as const;
export type InlineSuggestionEvent = (typeof INLINE_SUGGESTION_EVENTS)[number];

/**
 * Automatic suggestion (auto-suggestion.ts on the server): how long the conversation stays open and idle, with an empty
 * box, before the composer asks for the Agent's suggestion by itself. A code constant, changed with the code.
 */
export const AUTO_SUGGESTION_DWELL_MS = 1500;

/** Why the composer did not send its automatic request (recorded as customer.reply_suggestion_use auto_suppressed). */
export const AUTO_SUPPRESSIONS = ["typing", "paste", "composition", "draft", "hidden"] as const;
export type AutoSuppression = (typeof AUTO_SUPPRESSIONS)[number];

/**
 * Whether the automatic request must not be sent, and why; null when it may. Anything of the owner's own in the box,
 * an IME composition or a hidden tab stops it. `waited`: the idle wait had begun (the owner then started typing or
 * pasted); before it, text already in the box is a draft. Once stopped, the composer does not try again for the same
 * message: emptying the box or coming back to the tab does not restart it (the ✦ stays).
 */
export function autoSuppression(input: { draft: string; composing: boolean; hidden: boolean; pasted: boolean; waited: boolean }): AutoSuppression | null {
  if (input.hidden) return "hidden";
  if (input.composing) return "composition";
  if (!input.draft) return null;
  return !input.waited ? "draft" : input.pasted ? "paste" : "typing";
}

/** How long a stored suggestion may be offered again: the same window the outcome measurement attributes a reply in. */
export const INLINE_SUGGESTION_FRESH_MS = 2 * 3600_000;

/**
 * Whether the suggestion belongs to what is on screen: this business, this conversation, and the newest message shown.
 * A suggestion from another conversation, or one the customer (or anyone) has written after, is never shown.
 * An empty draft still belongs: its action or unanswered question is shown, only the ghost text is not.
 */
export function belongsHere(suggestion: InlineSuggestion | null, here: { businessId: string; conversationId: string; latestMessageId: string | null }) {
  return Boolean(suggestion && here.latestMessageId && suggestion.businessId === here.businessId
    && suggestion.conversationId === here.conversationId && suggestion.basedOn === here.latestMessageId);
}

/**
 * The part of the suggestion still to come after the owner's draft, or null when nothing should be shown.
 * Empty draft: the whole suggestion. A draft that is exactly the suggestion's beginning: the rest of it. Anything else
 * (the owner wrote their own text): null, so the owner's draft is never overwritten or mixed with the suggestion.
 */
export function ghostRemainder(draft: string, reply: string): string | null {
  if (!reply.trim()) return null;
  if (!draft) return reply;
  return reply.length > draft.length && reply.slice(0, draft.length) === draft ? reply.slice(draft.length) : null;
}

/** What the composer knows when a key goes down. */
export type InlineKeyInput = {
  key: string;
  shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean;
  /** IME composition in progress (KeyboardEvent.isComposing, or keyCode 229 on some soft keyboards). */
  composing: boolean;
  selectionStart: number; selectionEnd: number;
  draft: string;
  /** The ghost text shown now, or null. */
  remainder: string | null;
};
export type InlineKeyAction = "accept" | "dismiss" | null;

/**
 * Which key acts on the ghost text; null means the key keeps its normal behaviour (it is typed, sends, moves focus…).
 * - Space accepts only when it is unambiguous: the box is empty, the caret is in it with nothing selected, no modifier,
 *   no composition. As soon as the owner has written anything, Space is a normal space.
 * - Tab accepts the rest after the owner's own beginning, with the caret at the end and nothing selected.
 * - Escape dismisses. Enter is never taken: it keeps the composer's own behaviour, and accepting never sends.
 */
export function inlineKeyAction(input: InlineKeyInput): InlineKeyAction {
  if (!input.remainder || input.composing) return null;
  if (input.shiftKey || input.altKey || input.ctrlKey || input.metaKey) return null;
  if (input.key === "Escape") return "dismiss";
  const caretAtEnd = input.selectionStart === input.selectionEnd && input.selectionEnd === input.draft.length;
  if (!caretAtEnd) return null;
  if (input.key === " ") return input.draft === "" ? "accept" : null;
  if (input.key === "Tab") return "accept";
  return null;
}

/** The ghost text is shown only while the caret is at the end of the draft with nothing selected and no composition. */
export function ghostVisible(input: { remainder: string | null; dismissed: boolean; composing: boolean; selectionStart: number; selectionEnd: number; draft: string }) {
  return Boolean(input.remainder) && !input.dismissed && !input.composing
    && input.selectionStart === input.selectionEnd && input.selectionEnd === input.draft.length;
}

/**
 * Whether the conversation's latest stored suggestion may be offered again, with no model call:
 * it has something to show (a draft, an action or an unanswered question), it read the newest message of the conversation (so no customer, Agent or owner message came after it,
 * including an owner reply sent from the Instagram or WhatsApp app), no message was edited or deleted by the customer
 * after it, and it is recent. A suggestion that is not the conversation's latest is superseded and never offered.
 */
export function storedSuggestionValid(input: {
  suggestion: { reply: string; based_on: string | null; created_at: string; action?: string | null; unanswered?: boolean | null } | null;
  newestMessageId: string | null;
  /** A customer edited or deleted a message after the suggestion was made. */
  changedAfter: boolean;
  now: number;
}) {
  const s = input.suggestion;
  if (!s || !(s.reply.trim() || s.action || s.unanswered) || !s.based_on || !input.newestMessageId || s.based_on !== input.newestMessageId || input.changedAfter) return false;
  const at = Date.parse(s.created_at);
  return Number.isFinite(at) && at <= input.now && input.now - at < INLINE_SUGGESTION_FRESH_MS;
}

/**
 * Whether a draft that came from an accepted suggestion still answers the conversation, decided before it is queued.
 * The server's answer decides (the same freshness check that offers a stored suggestion): `current` is the
 * conversation's valid suggestion now, null when none is valid, undefined when the check could not be made.
 * Without a stored id (the suggestion was not kept) only the screen can be compared. Anything uncertain asks the
 * owner; a draft the owner wrote without a suggestion is never checked.
 */
export function acceptedStillCurrent(accepted: { id: string | null; basedOn: string | null } | null, check: {
  latestMessageId: string | null; current?: { id: string | null } | null;
}): boolean {
  if (!accepted) return true;
  if (accepted.basedOn !== check.latestMessageId) return false;
  if (!accepted.id) return true;
  return Boolean(check.current && check.current.id === accepted.id);
}
