"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import {
  acceptedStillCurrent, belongsHere, ghostRemainder, ghostVisible, inlineKeyAction,
  type InlineSuggestion,
} from "@/lib/conversations/inline-suggestion";
import {
  currentSuggestion, readStoredSuggestion as readStored, recordSuggestionEvent as record,
} from "@/lib/conversations/inline-suggestion-requests";

export type InlineSuggestionState = ReturnType<typeof useInlineSuggestion>;

/**
 * The suggestion the composer may show as ghost text for this conversation: the stored one read on open (no model
 * call), or one the owner asked for with "Sugjerim nga Agjenti". Shown only while it read the newest message on
 * screen, so a new customer message, an Agent reply or an owner reply from Instagram/WhatsApp hides it.
 */
export function useInlineSuggestion(here: { businessId: string; conversationId: string; latestMessageId: string | null; enabled: boolean }) {
  const [suggestion, setSuggestion] = useState<InlineSuggestion | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  /** The suggestion whose text the owner accepted into the box: checked again before sending. */
  const [accepted, setAccepted] = useState<InlineSuggestion | null>(null);
  /** What the composer shows now: the ghost, and whether part of it is past the box (then shown whole above it). */
  const [view, setView] = useState({ visible: false, clipped: false });
  const { businessId, conversationId, latestMessageId, enabled } = here;

  useEffect(() => {
    if (!enabled || !latestMessageId) return;
    let live = true;
    void readStored(businessId, conversationId, latestMessageId).then((found) => {
      // Only for the conversation and message still on screen; a suggestion the owner already has is not replaced.
      if (!live || !found || !belongsHere(found, { businessId, conversationId, latestMessageId })) return;
      setSuggestion((current) => current && belongsHere(current, { businessId, conversationId, latestMessageId }) ? current : found);
    });
    return () => { live = false; };
  }, [businessId, conversationId, latestMessageId, enabled]);

  const current = enabled && belongsHere(suggestion, here) ? suggestion : null;
  const keyOf = (s: InlineSuggestion) => s.id ?? `${s.conversationId}:${s.basedOn}:${s.reply.length}`;
  return {
    current,
    dismissed: Boolean(current && dismissedKey === keyOf(current)),
    accepted,
    /** A suggestion the owner asked for: it replaces any earlier one. */
    offer: useCallback((s: InlineSuggestion) => { setSuggestion(s); setDismissedKey(null); }, []),
    dismiss: (s: InlineSuggestion) => { setDismissedKey(keyOf(s)); record(s, "dismissed"); },
    accept: (s: InlineSuggestion) => { setAccepted(s); record(s, "accepted"); },
    displayed: (s: InlineSuggestion) => record(s, "displayed"),
    /** The ghost is shown but part of it is past the box: the whole text is shown with the suggestion, above. */
    clippedText: current && view.visible && view.clipped ? current.reply : null,
    report: useCallback((next: { visible: boolean; clipped: boolean }) =>
      setView((prev) => prev.visible === next.visible && prev.clipped === next.clipped ? prev : next), []),
    /**
     * Before a draft taken from a suggestion is queued: does it still answer the conversation? Asks the server's
     * freshness check (no model call). A draft written without a suggestion is not checked and never delayed.
     */
    stillCurrent: async () => {
      if (!accepted) return true;
      const current = accepted.id ? await currentSuggestion(businessId, conversationId) : null;
      return acceptedStillCurrent(accepted, { latestMessageId, current: accepted.id ? current : undefined });
    },
    /** After sending, or when the owner clears the box: the next draft is their own. */
    clearAccepted: useCallback(() => setAccepted(null), []),
  };
}

/**
 * The message box with the suggestion as ghost text behind the owner's own text. Space (empty box) or Tab (after the
 * owner's own beginning of it) accepts, Escape dismisses, and on a phone the small hint is tapped. Accepting only fills
 * the box: the owner edits and sends as always. Any text of the owner's own that is not the suggestion's beginning
 * hides the ghost and is never overwritten.
 */
export function InlineSuggestionField(props: {
  inline: InlineSuggestionState;
  value: string;
  onValue: (text: string) => void;
  textarea: { id: string; placeholder: string; maxLength: number };
}) {
  const t = useDashboardTranslator();
  const box = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const [selection, setSelection] = useState({ start: props.value.length, end: props.value.length });
  const caretToEnd = useRef(false);
  // The box's width decides how many lines the suggestion takes.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const resize = () => setWidth(box.current?.clientWidth ?? 0);
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const shown = useRef(new Set<string>());
  const { inline, value } = props;
  const { report } = inline;
  const suggestion = inline.current;
  const remainder = suggestion ? ghostRemainder(value, suggestion.reply) : null;
  const visible = ghostVisible({ remainder, dismissed: inline.dismissed, composing, selectionStart: selection.start, selectionEnd: selection.end, draft: value });

  useEffect(() => {
    if (!visible || !suggestion) return;
    const key = suggestion.id ?? suggestion.basedOn ?? "";
    if (shown.current.has(key)) return;
    shown.current.add(key);
    inline.displayed(suggestion);
  }, [visible, suggestion, inline]);

  // The ghost lines up with the text: same width (a scrollbar narrows the box) and the same scroll position.
  useLayoutEffect(() => {
    const el = box.current, ghost = mirror.current;
    if (caretToEnd.current && el) {
      caretToEnd.current = false;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setSelection({ start: el.value.length, end: el.value.length });
    }
    if (el && ghost) { ghost.style.width = `${el.clientWidth}px`; ghost.scrollTop = el.scrollTop; }
    // Part of the suggestion past the box (a long or multiline reply, a phone's narrow box): it is shown whole above.
    report({ visible, clipped: Boolean(ghost && ghost.scrollHeight - ghost.scrollTop > ghost.clientHeight + 1) });
  }, [value, visible, suggestion, width, report]);
  useEffect(() => () => report({ visible: false, clipped: false }), [report]);

  function readSelection() {
    const el = box.current;
    if (el) setSelection({ start: el.selectionStart, end: el.selectionEnd });
  }
  function accept() {
    if (!suggestion || remainder === null) return;
    caretToEnd.current = true;
    props.onValue(value + remainder);
    inline.accept(suggestion);
  }

  return (
    <div className="composer-field">
      {visible && (
        <div className="composer-ghost" ref={mirror} aria-hidden="true">
          <span className="composer-ghost-typed">{value}</span><span className="composer-ghost-rest">{remainder}</span>
        </div>
      )}
      <textarea
        ref={box}
        id={props.textarea.id}
        value={value}
        rows={1}
        maxLength={props.textarea.maxLength}
        placeholder={visible ? "" : props.textarea.placeholder}
        aria-describedby={visible ? "composer-ghost-hint" : undefined}
        onChange={(e) => {
          props.onValue(e.target.value);
          setSelection({ start: e.target.selectionStart, end: e.target.selectionEnd });
          if (!e.target.value) inline.clearAccepted();
        }}
        onSelect={readSelection}
        onFocus={readSelection}
        onScroll={(e) => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => { setComposing(false); readSelection(); }}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          const action = inlineKeyAction({
            key: e.key, shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey,
            composing: composing || e.nativeEvent.isComposing || e.keyCode === 229,
            selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, draft: value, remainder: visible ? remainder : null,
          });
          if (!action || !suggestion) return;
          e.preventDefault();
          if (action === "accept") accept();
          else inline.dismiss(suggestion);
        }}
      />
      {visible && suggestion && (
        <span className="composer-ghost-hint" id="composer-ghost-hint">
          {/* mousedown keeps the caret in the box, so a click accepts without losing focus. */}
          <button type="button" className="composer-ghost-accept" onMouseDown={(e) => e.preventDefault()} onClick={accept}
            title={suggestion.reply.slice(0, 600)}>
            <span aria-hidden="true">✦</span>
            <span className="composer-ghost-keys"><kbd>{value ? "Tab" : "Space"}</kbd> {t("për të pranuar")}</span>
            <span className="composer-ghost-tap">{t("Prano sugjerimin")}</span>
            <span className="sr-only">{t("Sugjerimi i Agjentit")}: {suggestion.reply}</span>
          </button>
          <button type="button" className="composer-ghost-dismiss" onMouseDown={(e) => e.preventDefault()}
            onClick={() => inline.dismiss(suggestion)} aria-label={t("Largo sugjerimin")} title={t("Largo sugjerimin (Esc)")}>
            <span aria-hidden="true">×</span>
          </button>
        </span>
      )}
    </div>
  );
}
