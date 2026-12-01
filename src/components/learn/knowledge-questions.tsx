"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { answerKnowledgeQuestion } from "@/lib/knowledge/request-actions";
import type { OpenKnowledgeRequest } from "@/lib/knowledge/requests";
import type { PreviewLine } from "@/lib/agent-configuration/service";

const scopes = [
  ["business", "Për të gjithë klientët", "Ruhet si njohuri: Agjenti e di edhe herët e tjera."],
  ["customer", "Vetëm për këta klientë", "Nuk ruhet si njohuri, p.sh. një datë ose vendim për rastin e tyre."],
  ["dismiss", "Mbylle pa përgjigje", "Agjenti nuk u shkruan klientëve që presin; i ndjek stafi nga bisedat."],
] as const;

/** Questions customers asked that the Agent's knowledge did not answer, each answered here or through the Assistant. */
export function KnowledgeQuestions({ slug, requests }: { slug: string; requests: OpenKnowledgeRequest[] | null }) {
  return <section className="learn-block" id="pyetjet" aria-labelledby="pyetjet-titulli">
    <h3 id="pyetjet-titulli">Pyetjet e klientëve{requests?.length ? <span className="learn-count">{requests.length}</span> : null}</h3>
    {requests === null ? <p className="muted-copy" role="alert">Pyetjet nuk u lexuan. Rifresko faqen.</p>
      : !requests.length ? <p className="muted-copy">Asnjë pyetje nuk pret përgjigjen tënde. Kur Agjenti nuk e di diçka, pyetja shfaqet këtu.</p>
      : <ul className="learn-proposals">{requests.map(request => <Question key={request.id} slug={slug} request={request} />)}</ul>}
  </section>;
}

function Question({ slug, request }: { slug: string; request: OpenKnowledgeRequest }) {
  const router = useRouter();
  const [scope, setScope] = useState<(typeof scopes)[number][0]>("business");
  const [answer, setAnswer] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [review, setReview] = useState<{ lines: PreviewLine[]; notice: string } | null>(null);
  const waiting = request.waiting === 1 ? "1 klient pret" : `${request.waiting} klientë presin`;

  async function submit(confirmed = false) {
    setBusy(true); setError("");
    const result = await answerKnowledgeQuestion(slug, { requestId: request.id, scope, ...(scope === "dismiss" ? {} : { answer }),
      ...(scope === "business" && title.trim() ? { title: title.trim() } : {}), confirmed }).catch(() => ({ error: "Përgjigja nuk u ruajt. Provo përsëri." }));
    setBusy(false);
    if ("review" in result && result.review) { setReview(result.review); return; }
    if (result.error) { setError(result.error); return; }
    setDone(("success" in result && result.success) || "U ruajt."); setReview(null);
    router.refresh();
  }

  if (done) return <li className="learn-proposal"><p className="muted-copy" role="status"><Icon name="check" size={14} /> {done}</p></li>;
  return <li className="learn-proposal is-open">
    <div className="learn-proposal-body">
      <p><b>{request.question}</b></p>
      <small className="muted-copy">{request.waiting ? `${waiting}: ` : "Askush nuk pret më. "}
        {request.conversations.map((chat, index) => <span key={chat.id}>{index ? ", " : ""}<Link className="inline-link" href={`/b/${slug}/inbox/${chat.id}`}>{chat.name ?? "Biseda"}</Link></span>)}
      </small>
      <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }} disabled={busy}>
        <legend className="sr-only">Si përgjigjesh</legend>
        {scopes.map(([value, label, hint]) => <label key={value} className="form-label" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <input type="radio" name={`scope-${request.id}`} checked={scope === value} onChange={() => { setScope(value); setReview(null); }} />
          <span><strong>{label}</strong><br /><small className="muted-copy">{hint}</small></span>
        </label>)}
        {scope !== "dismiss" && <label className="form-label">Përgjigjja jote
          <textarea className="field" rows={4} maxLength={8000} value={answer} onChange={event => { setAnswer(event.target.value); setReview(null); }} />
        </label>}
        {scope === "business" && <label className="form-label">Titulli i njohurisë (opsional)
          <input className="field" maxLength={200} placeholder={request.question} value={title} onChange={event => setTitle(event.target.value)} />
        </label>}
      </fieldset>
      {review && <div className="grid gap-2" role="alert">
        <p className="learn-difference"><Icon name="info" size={14} /> {review.notice || "Kjo përgjigje flet për diçka që Agjenti e di tashmë."}</p>
        <ul className="learn-matches">{review.lines.map((line, index) => <li key={index} className="differs"><div><b>{line.label}</b><p className="muted-copy">{line.before}</p><p>{line.after}</p></div></li>)}</ul>
      </div>}
      {error && <p className="form-feedback form-feedback-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary justify-self-start" disabled={busy || (scope !== "dismiss" && !answer.trim())} onClick={() => void submit(Boolean(review))}>
        {busy ? "Po ruhet…" : review ? "Ruaje gjithsesi" : scope === "dismiss" ? "Mbylle pyetjen" : "Ruaj përgjigjen"}
      </button>
    </div>
  </li>;
}
