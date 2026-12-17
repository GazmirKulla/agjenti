"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { answerKnowledgeQuestion } from "@/lib/knowledge/request-actions";
import type { AnsweredChat } from "@/lib/knowledge/requests";
import type { AnswerCandidate } from "@/lib/knowledge/answer-candidates";
import type { PreviewLine } from "@/lib/agent-configuration/service";
import "./waiting.css";

export type AnswerDone = { requestId: string; question: string; saved: boolean; dismissed: boolean; chats: AnsweredChat[]; answer: string };

const CHANNEL: Record<AnswerCandidate["channel"], string> = { agjenti: "nga Agjenti.app", instagram_app: "nga Instagram-i", whatsapp_app: "nga WhatsApp-i", other: "" };

/**
 * One question's answer: the text, "Ruaje si njohuri" (off: only for the customers who asked) and Dërgo; closing it
 * without an answer is a secondary step that asks once. The result goes to onDone, which outlives this form.
 * candidates: what the owner wrote to the customer after the question. Only a possibility, never assumed to answer it:
 * the owner uses one (it fills the answer, still unsent) or sets it aside; nothing is saved or closed by showing it.
 */
export function AnswerQuestion({ slug, requestId, question, candidates = [], onDone }: { slug: string; requestId: string; question: string; candidates?: AnswerCandidate[]; onDone: (done: AnswerDone) => void }) {
  const router = useRouter();
  const [answer, setAnswer] = useState("");
  const [saveAsKnowledge, setSaveAsKnowledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<{ lines: PreviewLine[]; notice: string } | null>(null);
  const [closing, setClosing] = useState(false);
  const [fromMessage, setFromMessage] = useState<string | null>(null);
  const [setAside, setSetAside] = useState<string[]>([]);
  const offered = candidates.filter(candidate => !setAside.includes(candidate.messageId) && candidate.messageId !== fromMessage);

  async function send(options: { dismiss?: boolean; confirmed?: boolean } = {}) {
    setBusy(true); setError("");
    const result = await answerKnowledgeQuestion(slug, { requestId, ...(options.dismiss ? { dismiss: true } : { answer, saveAsKnowledge, ...(fromMessage ? { fromMessage } : {}) }), confirmed: options.confirmed })
      .catch(() => ({ error: "Përgjigja nuk u ruajt. Provo përsëri." } as Awaited<ReturnType<typeof answerKnowledgeQuestion>>));
    setBusy(false);
    if (result.review) { setReview(result.review); return; }
    if (result.error || !result.done) { setError(result.error ?? "Përgjigja nuk u ruajt. Provo përsëri."); return; }
    onDone({ requestId, question, saved: result.done.scope === "business", dismissed: result.done.scope === "dismiss", chats: result.done.chats, answer: result.done.answer });
    router.refresh();
  }

  return <div className="answer-question">
    {offered.map(candidate => <div key={candidate.messageId} className="answer-candidate">
      <p className="answer-candidate-head">Ti i shkrove klientit {CHANNEL[candidate.channel]} pas pyetjes. A është kjo përgjigjja?</p>
      <blockquote>{candidate.body}</blockquote>
      <span className="answer-question-actions">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setAnswer(candidate.body.slice(0, 8000)); setFromMessage(candidate.messageId); setReview(null); }}>Përdore si përgjigje</button>
        <button type="button" className="answer-question-link" disabled={busy} onClick={() => setSetAside(list => [...list, candidate.messageId])}>Nuk i përgjigjet kësaj pyetjeje</button>
      </span>
    </div>)}
    {fromMessage && <p className="answer-candidate-head">Nga mesazhi yt te klienti; mund ta ndryshosh para se ta dërgosh.</p>}
    <label className="sr-only" htmlFor={`answer-${requestId}`}>Përgjigjja për: {question}</label>
    <textarea id={`answer-${requestId}`} className="field" rows={2} maxLength={8000} placeholder="Shkruaj përgjigjen…" value={answer} disabled={busy}
      onChange={event => { setAnswer(event.target.value); setReview(null); if (!event.target.value.trim()) setFromMessage(null); }} />
    {review && <div className="answer-question-review" role="alert">
      <p><Icon name="info" size={14} /> {review.notice || "Agjenti di tashmë diçka për këtë."}</p>
      <ul>{review.lines.map((line, index) => <li key={index}><b>{line.label}</b> {line.after}</li>)}</ul>
    </div>}
    {error && <p className="form-feedback form-feedback-error" role="alert">{error}</p>}
    {closing
      ? <div className="answer-question-row">
        <span>Mbylle? Agjenti nuk i shkruan klientit.</span>
        <span className="answer-question-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setClosing(false)}>Jo</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void send({ dismiss: true })}>Po, mbylle</button>
        </span>
      </div>
      : <div className="answer-question-row">
        <label className="answer-question-check"><input type="checkbox" checked={saveAsKnowledge} disabled={busy} onChange={event => { setSaveAsKnowledge(event.target.checked); setReview(null); }} /> Ruaje si njohuri</label>
        <span className="answer-question-actions">
          <button type="button" className="answer-question-link" disabled={busy} onClick={() => setClosing(true)}>Mbylle pa përgjigje</button>
          <button type="button" className="btn btn-primary" disabled={busy || !answer.trim()} onClick={() => void send({ confirmed: Boolean(review) })}>
            {busy ? "Po dërgohet…" : review ? "Dërgo gjithsesi" : "Dërgo"}
          </button>
        </span>
      </div>}
  </div>;
}

/**
 * What happened after an answer, kept on screen: who the Agent wrote to, who is past the 24 hours, and the knowledge.
 * In a conversation (here) it names no link to that same conversation; written: the Agent's message is in its thread.
 */
export function AnswerResult({ slug, done, here, written: inThread, onClose }: { slug: string; done: AnswerDone; here?: string; written?: boolean; onClose?: () => void }) {
  const written = done.chats.filter(chat => chat.written), lapsed = done.chats.filter(chat => !chat.written && !chat.ownerWrote);
  const wrote = done.dismissed ? [] : done.chats.filter(chat => chat.ownerWrote);
  const names = (chats: AnsweredChat[]) => chats.map(chat => chat.name ?? "klienti").join(", ");
  const title = done.dismissed ? "Pyetja u mbyll" : !written.length ? "U ruajt" : inThread ? `Agjenti i shkroi ${names(written)}` : `Agjenti po i shkruan ${names(written)}`;
  return <div className="answer-result" role="status">
    <p className="answer-result-title"><Icon name="check" size={16} /> <span>{title}</span>
      {onClose && <button type="button" className="answer-result-close" aria-label="Mbylle" onClick={onClose}><Icon name="close" size={16} /></button>}</p>
    {!done.dismissed && <blockquote>{done.answer}</blockquote>}
    {done.saved && <p className="answer-result-note">U ruajt edhe si njohuri.</p>}
    {wrote.map(chat => <p key={chat.conversationId} className="answer-result-lapsed">{chat.name ?? "Klienti"}: i shkrove vetë pas pyetjes, Agjenti nuk i shkruan sërish</p>)}
    {lapsed.map(chat => <p key={chat.conversationId} className="answer-result-lapsed">
      {chat.name ?? "Klienti"}: {done.dismissed ? "Agjenti nuk i shkruan" : "kaluan 24 orët"}
      {chat.conversationId === here ? (done.dismissed ? "" : " · Shkruaji vetë më poshtë") : <> · <Link className="inline-link" href={`/b/${slug}/inbox/${chat.conversationId}`}>Shkruaji vetë</Link></>}
    </p>)}
    {written.length === 1 && written[0].conversationId !== here && <Link className="inline-link" href={`/b/${slug}/inbox/${written[0].conversationId}`}>Hap bisedën</Link>}
  </div>;
}
