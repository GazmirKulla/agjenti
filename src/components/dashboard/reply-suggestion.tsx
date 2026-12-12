"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { ReplySuggestion } from "@/lib/conversations/reply-suggestion";

const actionLinks = {
  order: { label: "Krijo porosi", anchor: "krijo-porosi" },
  booking: { label: "Cakto takim", anchor: "cakto-takim" },
  customer: { label: "Ruaj kontaktin", anchor: "ruaj-kontaktin" },
} as const;

/**
 * "Sugjerim nga Agjenti" at the end of the messages, on the side where the Agent's replies appear: the agent's draft goes into the message box for the owner to edit
 * and send; a suggested action opens its form, filled from the conversation. Nothing is sent or created here.
 */
export function ReplySuggestionControl(props: {
  businessId: string;
  conversationId: string;
  slug: string;
  latestMessageId: string | null;
  draft: string;
  onDraft: (text: string) => void;
}) {
  const t = useDashboardTranslator();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<ReplySuggestion | null>(null);

  // What the Agent is doing, and what it found, stays in view at the end of the messages.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pending || suggestion || error) root.current?.scrollIntoView({ block: "nearest" });
  }, [pending, suggestion, error]);

  async function ask() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/businesses/${props.businessId}/conversations/${props.conversationId}/suggestion`, { method: "POST" });
      const json = await res.json().catch(() => null) as (ReplySuggestion & { error?: string }) | null;
      if (!res.ok || !json || typeof json.reply !== "string") throw new Error(json?.error || "Sugjerimi nuk u përgatit. Provo përsëri.");
      setSuggestion(json);
      if (json.reply && (!props.draft.trim() || window.confirm(t("Zëvendëso tekstin që ke shkruar me sugjerimin e Agjentit?")))) props.onDraft(json.reply);
    } catch (e) {
      setSuggestion(null);
      setError(e instanceof Error ? e.message : "Lidhja dështoi. Provo përsëri.");
    } finally {
      setPending(false);
    }
  }

  const stale = suggestion && suggestion.basedOn !== props.latestMessageId;
  const link = suggestion?.action ? actionLinks[suggestion.action.kind] : null;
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
      {suggestion && (
        <div className="reply-suggestion-result" role="status">
          {stale && <p className="reply-suggestion-note">{t("Klienti shkroi sërish pas këtij sugjerimi. Kërko një sugjerim të ri.")}</p>}
          {!suggestion.reply && !suggestion.action && !suggestion.unanswered && (
            <p className="reply-suggestion-note">{t("Nuk ka asgjë të hapur për t'iu përgjigjur klientit tani.")}</p>
          )}
          {suggestion.unanswered && (
            <p className="reply-suggestion-note">
              <b>{t("Burimet e biznesit nuk e përgjigjen")}:</b> {suggestion.unanswered.question}
              <small>“{suggestion.unanswered.evidence}”</small>
            </p>
          )}
          {suggestion.action && link && (
            <div className="reply-suggestion-action">
              <div>
                <b>{t("Veprimi i sugjeruar")}: {t(link.label)}</b>
                <span>{suggestion.action.reason}</span>
                <small>“{suggestion.action.evidence}”</small>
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
