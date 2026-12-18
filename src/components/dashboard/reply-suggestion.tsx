"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { ReplySuggestion } from "@/lib/conversations/reply-suggestion";
import { ghostRemainder } from "@/lib/conversations/inline-suggestion";
import type { InlineSuggestionState } from "@/components/dashboard/inline-suggestion";

const actionLinks = {
  order: { label: "Krijo porosi", anchor: "krijo-porosi" },
  booking: { label: "Cakto takim", anchor: "cakto-takim" },
  customer: { label: "Ruaj kontaktin", anchor: "ruaj-kontaktin" },
} as const;

/**
 * "Sugjerim nga Agjenti" at the end of the messages, on the side where the Agent's replies appear: the agent's draft appears in the message box as
 * ghost text for the owner to accept, edit and send (inline-suggestion.tsx); a suggested action opens its form, filled from the conversation. Nothing is sent or created here.
 */
export function ReplySuggestionControl(props: {
  businessId: string;
  conversationId: string;
  slug: string;
  latestMessageId: string | null;
  draft: string;
  onDraft: (text: string) => void;
  /** The message box's ghost text: the new suggestion is offered there, never written over the owner's draft. */
  inline: InlineSuggestionState;
}) {
  const t = useDashboardTranslator();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<ReplySuggestion | null>(null);
  /** The owner kept their own text instead of the new suggestion: its draft stays readable here. */
  const [kept, setKept] = useState(false);

  // Opened with a suggestion stored for this exact state (no model call): its action and unanswered question are shown
  // as well, with what was kept of them (the kind and the flag; the reason and quotes come with a new suggestion).
  const stored = !suggestion ? props.inline.current : null;
  // The whole draft, readable before it is accepted: when the ghost in the box shows only part of it, or when the
  // owner kept their own text instead.
  const fullText = props.inline.clippedText ?? (kept && suggestion?.reply ? suggestion.reply : null);

  // What the Agent is doing, and what it found, stays in view at the end of the messages.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pending || suggestion || error || fullText) root.current?.scrollIntoView({ block: "nearest" });
  }, [pending, suggestion, error, fullText]);

  async function ask() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/businesses/${props.businessId}/conversations/${props.conversationId}/suggestion`, { method: "POST" });
      const json = await res.json().catch(() => null) as (ReplySuggestion & { error?: string }) | null;
      if (!res.ok || !json || typeof json.reply !== "string") throw new Error(json?.error || "Sugjerimi nuk u përgatit. Provo përsëri.");
      setSuggestion(json);
      setKept(false);
      if (json.reply && json.reply !== props.draft) {
        const offered = { id: json.id ?? null, businessId: props.businessId, conversationId: props.conversationId, basedOn: json.basedOn, reply: json.reply };
        // Empty box, or the owner's text is its beginning: ghost text to accept. Their own other text: replaced only if they say so.
        if (ghostRemainder(props.draft, json.reply) !== null) props.inline.offer(offered);
        else if (window.confirm(t("Zëvendëso tekstin që ke shkruar me sugjerimin e Agjentit?"))) {
          props.onDraft(json.reply);
          props.inline.offer(offered);
          props.inline.accept(offered);
        } else setKept(true);
      }
    } catch (e) {
      setSuggestion(null);
      setError(e instanceof Error ? e.message : "Lidhja dështoi. Provo përsëri.");
    } finally {
      setPending(false);
    }
  }

  const stale = suggestion && suggestion.basedOn !== props.latestMessageId;
  const action = suggestion ? suggestion.action : stored?.action ? { kind: stored.action, reason: null, evidence: null } : null;
  const unanswered = suggestion ? suggestion.unanswered : stored?.unanswered ? { question: null, evidence: null } : null;
  const link = action ? actionLinks[action.kind] : null;
  return (
    <div className="reply-suggestion" ref={root}>
      {pending && <div className="chat-typing" aria-hidden="true"><i /><i /><i /></div>}
      <button
        type="button"
        className="reply-suggestion-start"
        onClick={() => void ask()}
        disabled={pending}
      >
        <span aria-hidden>✦</span>
        {pending ? t("Agjenti po lexon bisedën…") : suggestion ? t("Sugjerim i ri nga Agjenti") : t("Sugjerim nga Agjenti")}
      </button>
      {error && <p role="alert" className="text-sm text-danger">{t(error)}</p>}
      {(suggestion || action || unanswered || fullText) && (
        <div className="reply-suggestion-result" role="status">
          {stale && <p className="reply-suggestion-note">{t("Klienti shkroi sërish pas këtij sugjerimi. Kërko një sugjerim të ri.")}</p>}
          {suggestion && !suggestion.reply && !suggestion.action && !suggestion.unanswered && (
            <p className="reply-suggestion-note">{t("Nuk ka asgjë të hapur për t'iu përgjigjur klientit tani.")}</p>
          )}
          {fullText && (
            <div className="reply-suggestion-draft">
              <small>{t(kept ? "Sugjerimi i Agjentit (teksti yt u ruajt)" : "Sugjerimi i plotë, para se ta pranosh")}</small>
              <p>{fullText}</p>
            </div>
          )}
          {unanswered && (unanswered.question ? (
            <p className="reply-suggestion-note">
              <b>{t("Burimet e biznesit nuk e përgjigjen")}:</b> {unanswered.question}
              <small>“{unanswered.evidence}”</small>
            </p>
          ) : (
            <p className="reply-suggestion-note">
              <b>{t("Burimet e biznesit nuk e përgjigjen")}:</b> {t("Agjenti gjeti një pyetje pa përgjigje në burimet e biznesit. Kërko një sugjerim të ri për ta parë.")}
            </p>
          ))}
          {action && link && (
            <div className="reply-suggestion-action">
              <div>
                <b>{t("Veprimi i sugjeruar")}: {t(link.label)}</b>
                {action.reason && <span>{action.reason}</span>}
                {action.evidence && <small>“{action.evidence}”</small>}
              </div>
              <Link className="btn btn-ghost" href={`/b/${props.slug}/inbox/${props.conversationId}/customer#${link.anchor}`}>
                {t(link.label)} →
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
