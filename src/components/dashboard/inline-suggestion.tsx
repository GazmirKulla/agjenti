"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { ReplySuggestion } from "@/lib/conversations/reply-suggestion";
import {
  acceptedStillCurrent, AUTO_SUGGESTION_DWELL_MS, autoSuppression, belongsHere, ghostRemainder, ghostVisible, inlineKeyAction,
  type AutoSuppression, type InlineSuggestion,
} from "@/lib/conversations/inline-suggestion";
import {
  currentSuggestion, readStoredSuggestion as readStored, recordAutoSuppression, recordSuggestionEvent as record,
} from "@/lib/conversations/inline-suggestion-requests";

export type InlineSuggestionState = ReturnType<typeof useInlineSuggestion>;

/** auto: the composer asked by itself (its failures stay silent and it never moves the page). */
type Generation = { pending: boolean; error: string | null; result: ReplySuggestion | null; auto: boolean };

/**
 * The suggestion the composer may show as ghost text for this conversation: the stored one read on open (no model
 * call), or one the owner asked for with the composer's ✦ button ("Sugjerim nga Agjenti"). Shown only while it read
 * the newest message on screen, so a new customer message, an Agent reply or an owner reply from Instagram/WhatsApp
 * hides it. The last generation's full result (its action and unanswered question, with reasons and quotes) is kept
 * here too, for the note under the messages.
 * Automatic suggestion (only where the server allows it, auto-suggestion.ts): with no stored suggestion, the composer
 * asks by itself once, after the owner has had the conversation open and idle (InlineSuggestionField). Its answer is
 * only ever offered as ghost text, like a stored one; it never writes into the box.
 */
export function useInlineSuggestion(here: { businessId: string; conversationId: string; latestMessageId: string | null; enabled: boolean }) {
  const [suggestion, setSuggestion] = useState<InlineSuggestion | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  /** The suggestion whose text the owner accepted into the box: checked again before sending. */
  const [accepted, setAccepted] = useState<InlineSuggestion | null>(null);
  const [generation, setGeneration] = useState<Generation>({ pending: false, error: null, result: null, auto: false });
  const generating = useRef(false);
  /** The newest message the server allowed an automatic request for; cleared once it is sent or stopped. */
  const [autoAllowed, setAutoAllowed] = useState<string | null>(null);
  const { businessId, conversationId, latestMessageId, enabled } = here;
  const latest = useRef(latestMessageId);
  useEffect(() => { latest.current = latestMessageId; }, [latestMessageId]);

  useEffect(() => {
    if (!enabled || !latestMessageId) return;
    let live = true;
    void readStored(businessId, conversationId, latestMessageId).then(({ suggestion: found, auto }) => {
      if (!live) return;
      // With none stored, the server may allow one automatic request for this message.
      if (!found) { if (auto) setAutoAllowed(latestMessageId); return; }
      // Only for the conversation and message still on screen; a suggestion the owner already has is not replaced.
      if (!belongsHere(found, { businessId, conversationId, latestMessageId })) return;
      setSuggestion((current) => current && belongsHere(current, { businessId, conversationId, latestMessageId }) ? current : found);
    });
    return () => { live = false; };
  }, [businessId, conversationId, latestMessageId, enabled]);

  const current = enabled && belongsHere(suggestion, here) ? suggestion : null;
  const keyOf = (s: InlineSuggestion) => s.id ?? `${s.conversationId}:${s.basedOn}:${s.reply.length}`;
  const offer = useCallback((s: InlineSuggestion) => { setSuggestion(s); setDismissedKey(null); }, []);

  /** The message the composer may still ask for automatically: allowed, still the newest, nothing shown or being asked. */
  const autoFor = enabled && autoAllowed && autoAllowed === latestMessageId && !current && !generation.pending ? autoAllowed : null;

  /**
   * The automatic request, after the idle wait: the server checks every rule again and answers 409 when it may not
   * ask. Shown only if the conversation still ends with the same message; any failure is silent (the ✦ stays).
   */
  const autoGenerate = useCallback(async (basedOn: string) => {
    setAutoAllowed(null);
    if (generating.current) return;
    generating.current = true;
    setGeneration((g) => ({ ...g, pending: true, error: null, auto: true }));
    let answer: ReplySuggestion | null = null;
    try {
      const res = await fetch(`/api/businesses/${businessId}/conversations/${conversationId}/suggestion?auto=${encodeURIComponent(basedOn)}`, { method: "POST" });
      const json = await res.json().catch(() => null) as ReplySuggestion | null;
      if (res.ok && json && typeof json.reply === "string" && json.basedOn === basedOn && latest.current === basedOn) answer = json;
    } catch { /* silent: nothing was asked for by the owner */ }
    generating.current = false;
    setGeneration((g) => answer ? { pending: false, error: null, result: answer, auto: true } : { ...g, pending: false, auto: true });
    if (answer?.reply) offer({ id: answer.id ?? null, businessId, conversationId, basedOn: answer.basedOn, reply: answer.reply,
      action: answer.action?.kind ?? null, unanswered: Boolean(answer.unanswered) });
  }, [businessId, conversationId, offer]);

  /** The automatic request was not sent (the owner began writing, or left the tab): recorded, and not tried again here. */
  const suppressAuto = useCallback((basedOn: string, reason: AutoSuppression) => {
    setAutoAllowed(null);
    recordAutoSuppression(businessId, conversationId, basedOn, reason);
  }, [businessId, conversationId]);
  const accept = (s: InlineSuggestion) => { setAccepted(s); record(s, "accepted"); };

  /**
   * "Sugjerim nga Agjenti", asked for by the owner: the same request as before (one model reading, nothing sent).
   * The draft becomes ghost text when the box is empty or holds its beginning; over the owner's own other text it is
   * written only if they agree, otherwise it waits as ghost text until the box is emptied.
   */
  async function generate(draft: string, setDraft: (text: string) => void, confirmReplace: () => boolean) {
    if (generating.current) return;
    generating.current = true;
    setAutoAllowed(null);
    setGeneration((g) => ({ ...g, pending: true, error: null, auto: false }));
    try {
      const res = await fetch(`/api/businesses/${businessId}/conversations/${conversationId}/suggestion`, { method: "POST" });
      const json = await res.json().catch(() => null) as (ReplySuggestion & { error?: string }) | null;
      if (!res.ok || !json || typeof json.reply !== "string") throw new Error(json?.error || "Sugjerimi nuk u përgatit. Provo përsëri.");
      setGeneration({ pending: false, error: null, result: json, auto: false });
      if (json.reply && json.reply !== draft) {
        const offered: InlineSuggestion = { id: json.id ?? null, businessId, conversationId, basedOn: json.basedOn, reply: json.reply,
          action: json.action?.kind ?? null, unanswered: Boolean(json.unanswered) };
        offer(offered);
        if (ghostRemainder(draft, json.reply) === null && confirmReplace()) {
          setDraft(json.reply);
          accept(offered);
        }
      }
    } catch (e) {
      setGeneration({ pending: false, error: e instanceof Error ? e.message : "Lidhja dështoi. Provo përsëri.", result: null, auto: false });
    } finally {
      generating.current = false;
    }
  }

  return {
    enabled,
    current,
    dismissed: Boolean(current && dismissedKey === keyOf(current)),
    accepted,
    generation,
    generate,
    autoFor,
    autoGenerate,
    suppressAuto,
    offer,
    dismiss: (s: InlineSuggestion) => { setDismissedKey(keyOf(s)); record(s, "dismissed"); },
    accept,
    displayed: (s: InlineSuggestion) => record(s, "displayed"),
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

const keep = (e: React.MouseEvent) => e.preventDefault();
/** Lines of a suggestion the box shows before "Shiko të plotë" is offered. */
const GHOST_LINES = 3;

/**
 * The message box as the one place the suggested reply appears: ghost text behind the owner's own text, read whole in
 * the box (a long reply opens with "Shiko të plotë" and scrolls past the box's limit), with its keys in a slim footer.
 * Space (empty box) or Tab (after the owner's own beginning of it) accepts, Escape dismisses; on a phone the footer's
 * words are tapped. Accepting only fills the box: the owner edits and sends as always. Text of the owner's own that is
 * not the suggestion's beginning hides the ghost and is never overwritten. The ✦ button asks for a suggestion.
 * Rendered inside .composer-box, around the send button (CSS order places the footer on its own row).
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
  /** The owner opened the whole reply in the box. */
  const [expanded, setExpanded] = useState(false);
  /**
   * The reply's full height (box padding included), the height of GHOST_LINES lines in this box, and whether the reply
   * is taller than that (only then is "Shiko të plotë" offered).
   */
  const [fit, setFit] = useState({ overflow: false, height: 0, limit: 0 });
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
  const suggestion = inline.current;

  // The automatic request: after AUTO_SUGGESTION_DWELL_MS with the box empty, no composition and the tab visible.
  // Any text of the owner's (typed, pasted or already there), a composition or a hidden tab stops it for this message;
  // switching conversation or leaving the Inbox unmounts this and clears the wait. Checked once more before sending.
  const idle = useRef({ value, composing, pasted: false, waited: false });
  useEffect(() => { idle.current.value = value; idle.current.composing = composing; }, [value, composing]);
  const { autoFor, autoGenerate, suppressAuto } = inline;
  const hasText = value !== "";
  useEffect(() => {
    if (!autoFor) { idle.current.waited = false; idle.current.pasted = false; return; }
    const now = () => autoSuppression({ draft: idle.current.value, composing: idle.current.composing,
      hidden: document.visibilityState === "hidden", pasted: idle.current.pasted, waited: idle.current.waited });
    const stopped = now();
    if (stopped) { suppressAuto(autoFor, stopped); return; }
    idle.current.waited = true;
    const timer = window.setTimeout(() => {
      const late = now();
      if (late) suppressAuto(autoFor, late); else void autoGenerate(autoFor);
    }, AUTO_SUGGESTION_DWELL_MS);
    const hidden = () => { if (document.visibilityState === "hidden") { window.clearTimeout(timer); suppressAuto(autoFor, "hidden"); } };
    document.addEventListener("visibilitychange", hidden);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", hidden); };
  }, [autoFor, autoGenerate, suppressAuto, hasText, composing]);
  const remainder = suggestion ? ghostRemainder(value, suggestion.reply) : null;
  const visible = ghostVisible({ remainder, dismissed: inline.dismissed, composing, selectionStart: selection.start, selectionEnd: selection.end, draft: value });
  const open = expanded && visible;

  useEffect(() => {
    if (!visible || !suggestion) return;
    const key = suggestion.id ?? suggestion.basedOn ?? "";
    if (shown.current.has(key)) return;
    shown.current.add(key);
    inline.displayed(suggestion);
  }, [visible, suggestion, inline]);
  // A new suggestion, or none shown, starts collapsed.
  useEffect(() => { if (!visible) setExpanded(false); }, [visible]);
  useEffect(() => { setExpanded(false); }, [suggestion?.id, suggestion?.reply]);

  // The ghost lines up with the text: same width (a scrollbar narrows the box) and, collapsed, the same scroll position.
  useLayoutEffect(() => {
    const el = box.current, ghost = mirror.current;
    if (caretToEnd.current && el) {
      caretToEnd.current = false;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setSelection({ start: el.value.length, end: el.value.length });
    }
    if (!el || !ghost) return;
    ghost.style.width = `${el.clientWidth}px`;
    if (!open) ghost.scrollTop = el.scrollTop;
    // The ghost is as tall as its text (up to the box), so its scroll height is the reply's own height.
    const height = ghost.scrollHeight;
    const style = getComputedStyle(el);
    const limit = Math.ceil(GHOST_LINES * parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom));
    const overflow = height > limit + 1;
    setFit((prev) => prev.overflow === overflow && prev.height === height && prev.limit === limit ? prev : { overflow, height, limit });
  }, [value, visible, suggestion, width, open]);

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
  function focusEnd() {
    const el = box.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }

  const { pending, error } = inline.generation;
  const footer = pending || Boolean(error) || (visible && suggestion);
  const asked = Boolean(inline.generation.result || suggestion);
  const label = t(asked ? "Sugjerim i ri nga Agjenti" : "Sugjerim nga Agjenti");
  const suggestButton = (
    <button type="button" className="composer-suggest" onMouseDown={keep} disabled={pending} aria-busy={pending} aria-label={label} title={label}
      onClick={() => void inline.generate(value, props.onValue, () => window.confirm(t("Zëvendëso tekstin që ke shkruar me sugjerimin e Agjentit?")))}>
      <span aria-hidden="true">✦</span>
    </button>
  );

  return (
    <>
      <div className={`composer-field${open ? " is-open" : ""}`}>
        {visible && (
          // Open, the reply scrolls here when it is longer than the box may grow; a click returns to typing.
          <div className="composer-ghost" ref={mirror} aria-hidden="true" onMouseDown={open ? (e) => { keep(e); focusEnd(); } : undefined}>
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
          // Shown: up to GHOST_LINES lines of the reply; opened in full: all of it, up to the box's preview limit.
          style={!visible || !fit.height ? undefined : open ? { minHeight: `min(${fit.height}px, var(--ui-composer-preview-max))` }
            : { minHeight: `${Math.min(fit.height, fit.limit)}px` }}
          aria-describedby={visible ? "composer-suggestion" : undefined}
          onChange={(e) => {
            props.onValue(e.target.value);
            setSelection({ start: e.target.selectionStart, end: e.target.selectionEnd });
            if (!e.target.value) inline.clearAccepted();
          }}
          onSelect={readSelection}
          onFocus={readSelection}
          onScroll={(e) => { if (mirror.current && !open) mirror.current.scrollTop = e.currentTarget.scrollTop; }}
          onPaste={() => { idle.current.pasted = true; }}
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
      </div>
      {/* Beside Send while the box is the owner's; in the footer (as "new suggestion") while a suggestion is shown there,
          so the reply keeps the box's full width. */}
      {inline.enabled && !footer && suggestButton}
      {footer && (
        <div className="composer-footer" id="composer-suggestion">
          {pending ? (
            <span className="composer-footer-status" role="status"><span className="composer-dots" aria-hidden="true"><i /><i /><i /></span>{t("Agjenti po lexon bisedën…")}</span>
          ) : error ? (
            <span className="composer-footer-error" role="alert">{t(error)}</span>
          ) : suggestion && (
            <>
              <span className="sr-only">{t("Sugjerimi i Agjentit")}: {suggestion.reply}</span>
              <button type="button" className="composer-footer-accept" onMouseDown={keep} onClick={accept}>
                <kbd>{value ? "Tab" : "Space"}</kbd>
                <span className="composer-footer-keys">{t(value ? "për ta plotësuar" : "për ta pranuar")}</span>
                <span className="composer-footer-tap">{t("Prano")}</span>
              </button>
              <button type="button" onMouseDown={keep} onClick={() => inline.dismiss(suggestion)}>
                <kbd>Esc</kbd>
                <span className="composer-footer-keys">{t("për ta larguar")}</span>
                <span className="composer-footer-tap">{t("Largo")}</span>
              </button>
              {(fit.overflow || open) && (
                <button type="button" className="composer-footer-more" onMouseDown={keep} aria-expanded={open}
                  onClick={() => setExpanded((v) => !v)}>
                  {t(open ? "Më pak" : "Shiko të plotë")}
                </button>
              )}
            </>
          )}
          {inline.enabled && suggestButton}
        </div>
      )}
    </>
  );
}
