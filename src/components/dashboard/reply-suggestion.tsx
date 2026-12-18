"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useDashboardTranslator } from "@/components/dashboard/language";
import type { InlineSuggestionState } from "@/components/dashboard/inline-suggestion";

const actionLinks = {
  order: { label: "Krijo porosi", anchor: "krijo-porosi" },
  booking: { label: "Cakto takim", anchor: "cakto-takim" },
  customer: { label: "Ruaj kontaktin", anchor: "ruaj-kontaktin" },
} as const;

/**
 * What the Agent's suggestion found besides the reply, at the end of the messages on the Agent's side: the next action
 * (it opens its form, filled from the conversation) and the question the business's sources do not answer. The reply
 * itself is only in the message box (inline-suggestion.tsx), and is asked for there. Nothing is sent or created here.
 * Renders nothing when there is nothing to add.
 */
export function ReplySuggestionInfo(props: {
  conversationId: string;
  slug: string;
  latestMessageId: string | null;
  inline: InlineSuggestionState;
}) {
  const t = useDashboardTranslator();
  const { auto } = props.inline.generation;
  // An automatic suggestion the conversation has moved past is simply dropped: the owner never asked for it.
  const asked = props.inline.generation.result;
  const result = asked && auto && asked.basedOn !== props.latestMessageId ? null : asked;
  // Opened with a suggestion stored for this exact state (no model call): its action and unanswered question are shown
  // with what was kept of them (the kind and the flag; the reason and quotes come with a new suggestion).
  const stored = !result ? props.inline.current : null;
  const stale = Boolean(result && result.basedOn !== props.latestMessageId);
  const nothingOpen = Boolean(result && !result.reply && !result.action && !result.unanswered);
  const action = result ? result.action : stored?.action ? { kind: stored.action, reason: null, evidence: null } : null;
  const unanswered = result ? result.unanswered : stored?.unanswered ? { question: null, evidence: null } : null;
  const link = action ? actionLinks[action.kind] : null;
  const any = stale || nothingOpen || Boolean(unanswered) || Boolean(link);

  // What the Agent found, when the owner asked, stays in view at the end of the messages; an automatic one never moves the page.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result && !auto) root.current?.scrollIntoView({ block: "nearest" });
  }, [result, auto]);

  if (!any) return null;
  return (
    <div className="reply-suggestion" ref={root} role="status">
      <div className="reply-suggestion-result">
        {stale && <p className="reply-suggestion-note">{t("Klienti shkroi sërish pas këtij sugjerimi. Kërko një sugjerim të ri.")}</p>}
        {nothingOpen && <p className="reply-suggestion-note">{t("Nuk ka asgjë të hapur për t'iu përgjigjur klientit tani.")}</p>}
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
    </div>
  );
}
