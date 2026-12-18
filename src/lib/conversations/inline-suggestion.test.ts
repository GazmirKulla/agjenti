import { describe, expect, it } from "vitest";
import {
  autoSuppression, belongsHere, ghostRemainder, ghostVisible, inlineKeyAction, INLINE_SUGGESTION_FRESH_MS, acceptedStillCurrent, storedSuggestionValid,
  type InlineKeyInput, type InlineSuggestion,
} from "./inline-suggestion";

const REPLY = "Po, e kemi në të zezë dhe të bardhë.\nDërgesa është 2–3 ditë.";
const key = (over: Partial<InlineKeyInput>): InlineKeyInput => ({
  key: " ", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, composing: false,
  selectionStart: 0, selectionEnd: 0, draft: "", remainder: REPLY, ...over,
});
const atEnd = (draft: string, over: Partial<InlineKeyInput> = {}) =>
  key({ draft, selectionStart: draft.length, selectionEnd: draft.length, remainder: ghostRemainder(draft, REPLY), ...over });

describe("keyboard", () => {
  it("Space accepts the visible suggestion only in an empty box", () => {
    expect(inlineKeyAction(key({}))).toBe("accept");
  });

  it("Space stays a normal space once the owner has written anything, even when it continues the suggestion", () => {
    expect(inlineKeyAction(atEnd("Po,"))).toBeNull();
    expect(ghostRemainder("Po,", REPLY)).toBe(REPLY.slice(3));
  });

  it("Space is a normal space with no suggestion, a modifier, a composition or a selection", () => {
    expect(inlineKeyAction(key({ remainder: null }))).toBeNull();
    expect(inlineKeyAction(key({ shiftKey: true }))).toBeNull();
    expect(inlineKeyAction(key({ ctrlKey: true }))).toBeNull();
    expect(inlineKeyAction(key({ composing: true }))).toBeNull();
    expect(inlineKeyAction(atEnd("Po", { selectionStart: 0 }))).toBeNull();
  });

  it("Tab accepts the rest after the owner's own beginning, only with the caret at the end", () => {
    expect(inlineKeyAction(atEnd("Po, e kemi", { key: "Tab" }))).toBe("accept");
    expect(inlineKeyAction(atEnd("Po, e kemi", { key: "Tab", selectionStart: 2, selectionEnd: 2 }))).toBeNull();
    expect(inlineKeyAction(atEnd("Po, e kemi", { key: "Tab", shiftKey: true }))).toBeNull();
  });

  it("Enter is never taken: accepting never sends", () => {
    expect(inlineKeyAction(key({ key: "Enter" }))).toBeNull();
    expect(inlineKeyAction(atEnd("Po", { key: "Enter" }))).toBeNull();
  });

  it("Escape dismisses a visible suggestion and does nothing otherwise", () => {
    expect(inlineKeyAction(key({ key: "Escape" }))).toBe("dismiss");
    expect(inlineKeyAction(key({ key: "Escape", remainder: null }))).toBeNull();
  });

  it("ordinary letters are typed, never intercepted", () => {
    for (const k of ["P", "a", "ë", "1", "Backspace", "ArrowLeft"]) expect(inlineKeyAction(key({ key: k }))).toBeNull();
  });
});

describe("what the owner types", () => {
  it("shows the whole suggestion in an empty box and the rest after a matching beginning, multiline included", () => {
    expect(ghostRemainder("", REPLY)).toBe(REPLY);
    expect(ghostRemainder("Po, e kemi në të zezë dhe të bardhë.\nDër", REPLY)).toBe("gesa është 2–3 ditë.");
  });

  it("hides the ghost as soon as the owner's text diverges, and never alters their draft", () => {
    expect(ghostRemainder("Jo", REPLY)).toBeNull();
    expect(ghostRemainder("po, e kemi", REPLY)).toBeNull(); // a different character is different text
    expect(ghostRemainder("Po,  e", REPLY)).toBeNull();
  });

  it("shows nothing when the draft already is the suggestion, or the suggestion is empty", () => {
    expect(ghostRemainder(REPLY, REPLY)).toBeNull();
    expect(ghostRemainder("", "  ")).toBeNull();
  });

  it("accepting (key or tap) gives exactly the suggestion, which the owner can then edit freely", () => {
    const draft = "Po, e kemi";
    const accepted = draft + ghostRemainder(draft, REPLY)!;
    expect(accepted).toBe(REPLY);
    const edited = accepted.replace("2–3", "3–4");
    expect(ghostRemainder(edited, REPLY)).toBeNull(); // the edit is kept; nothing is shown over it
  });

  it("a paste that matches the beginning keeps the rest; one that does not hides it", () => {
    expect(ghostRemainder("Po, e kemi në të zezë", REPLY)).toBe(" dhe të bardhë.\nDërgesa është 2–3 ditë.");
    expect(ghostRemainder("Përshëndetje!", REPLY)).toBeNull();
  });

  it("shows the ghost only with the caret at the end, nothing selected, no composition and not dismissed", () => {
    const base = { remainder: "x", dismissed: false, composing: false, selectionStart: 2, selectionEnd: 2, draft: "Po" };
    expect(ghostVisible(base)).toBe(true);
    expect(ghostVisible({ ...base, dismissed: true })).toBe(false);
    expect(ghostVisible({ ...base, composing: true })).toBe(false);
    expect(ghostVisible({ ...base, selectionStart: 0 })).toBe(false);
    expect(ghostVisible({ ...base, remainder: null })).toBe(false);
  });
});

describe("which suggestion may be shown", () => {
  const s: InlineSuggestion = { id: "s1", businessId: "b1", conversationId: "c1", basedOn: "m9", reply: REPLY };
  const here = { businessId: "b1", conversationId: "c1", latestMessageId: "m9" };

  it("only the suggestion of this business, this conversation and the newest message on screen", () => {
    expect(belongsHere(s, here)).toBe(true);
    expect(belongsHere(s, { ...here, conversationId: "c2" })).toBe(false); // conversation switched
    expect(belongsHere(s, { ...here, businessId: "b2" })).toBe(false);
    expect(belongsHere(s, { ...here, latestMessageId: "m10" })).toBe(false); // a new message, any author
    expect(belongsHere(s, { ...here, latestMessageId: null })).toBe(false);
    // an empty draft still belongs (its action or question is shown); it simply has no ghost text
    expect(belongsHere({ ...s, reply: "", action: "order" }, here)).toBe(true);
    expect(ghostRemainder("", "")).toBeNull();
    expect(belongsHere(null, here)).toBe(false);
  });

  const now = Date.parse("2026-12-18T12:00:00Z");
  const stored = { reply: REPLY, based_on: "m9", created_at: "2026-12-18T11:30:00Z" };
  it("a stored suggestion is offered again only while it read the newest message, nothing changed and it is recent", () => {
    expect(storedSuggestionValid({ suggestion: stored, newestMessageId: "m9", changedAfter: false, now })).toBe(true);
    // a customer message, an Agent reply or an owner reply from the Instagram/WhatsApp app came after it
    expect(storedSuggestionValid({ suggestion: stored, newestMessageId: "m10", changedAfter: false, now })).toBe(false);
    // the customer edited or deleted a message after it
    expect(storedSuggestionValid({ suggestion: stored, newestMessageId: "m9", changedAfter: true, now })).toBe(false);
    expect(storedSuggestionValid({ suggestion: stored, newestMessageId: "m9", changedAfter: false, now: now + INLINE_SUGGESTION_FRESH_MS })).toBe(false);
    expect(storedSuggestionValid({ suggestion: { ...stored, reply: "" }, newestMessageId: "m9", changedAfter: false, now })).toBe(false);
    // the Agent's other output is kept: an action or an unanswered question alone is still offered
    expect(storedSuggestionValid({ suggestion: { ...stored, reply: "", action: "booking" }, newestMessageId: "m9", changedAfter: false, now })).toBe(true);
    expect(storedSuggestionValid({ suggestion: { ...stored, reply: "", unanswered: true }, newestMessageId: "m9", changedAfter: false, now })).toBe(true);
    expect(storedSuggestionValid({ suggestion: { ...stored, based_on: null }, newestMessageId: null, changedAfter: false, now })).toBe(false);
    expect(storedSuggestionValid({ suggestion: { ...stored, created_at: "x" }, newestMessageId: "m9", changedAfter: false, now })).toBe(false);
    expect(storedSuggestionValid({ suggestion: null, newestMessageId: "m9", changedAfter: false, now })).toBe(false);
  });

  it("before sending, an accepted suggestion must still be the conversation's valid one on the server", () => {
    const accepted = { id: "s1", basedOn: "m9" };
    expect(acceptedStillCurrent(accepted, { latestMessageId: "m9", current: { id: "s1" } })).toBe(true);
    // the server no longer holds it valid: a message the screen has not shown yet, an edit, or it aged out
    expect(acceptedStillCurrent(accepted, { latestMessageId: "m9", current: null })).toBe(false);
    // a newer suggestion superseded it
    expect(acceptedStillCurrent(accepted, { latestMessageId: "m9", current: { id: "s2" } })).toBe(false);
    // the check could not be made: the owner decides
    expect(acceptedStillCurrent(accepted, { latestMessageId: "m9", current: undefined })).toBe(false);
    // the screen already shows a newer message
    expect(acceptedStillCurrent(accepted, { latestMessageId: "m10", current: { id: "s1" } })).toBe(false);
    // not stored: only the screen can be compared
    expect(acceptedStillCurrent({ id: null, basedOn: "m9" }, { latestMessageId: "m9" })).toBe(true);
    // a draft the owner wrote without a suggestion is never checked
    expect(acceptedStillCurrent(null, { latestMessageId: "m10" })).toBe(true);
  });
});

describe("autoSuppression: the automatic request is sent only into an idle, empty, visible composer", () => {
  const idle = { draft: "", composing: false, hidden: false, pasted: false, waited: true };
  it("allows it with an empty box, no composition and a visible tab", () => {
    expect(autoSuppression(idle)).toBeNull();
    expect(autoSuppression({ ...idle, waited: false })).toBeNull();
  });
  it("stops it for text already in the box, typed during the wait, or pasted", () => {
    expect(autoSuppression({ ...idle, draft: "P", waited: false })).toBe("draft");
    expect(autoSuppression({ ...idle, draft: "P" })).toBe("typing");
    expect(autoSuppression({ ...idle, draft: "Përshëndetje", pasted: true })).toBe("paste");
    // A single space or a line break is still the owner's own text.
    expect(autoSuppression({ ...idle, draft: " " })).toBe("typing");
  });
  it("stops it while an IME composition is open, even before any text, and in a hidden tab", () => {
    expect(autoSuppression({ ...idle, composing: true })).toBe("composition");
    expect(autoSuppression({ ...idle, hidden: true })).toBe("hidden");
    expect(autoSuppression({ ...idle, hidden: true, draft: "x" })).toBe("hidden");
  });
});
