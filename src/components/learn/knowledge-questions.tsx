"use client";
import Link from "next/link";
import { useState } from "react";
import type { OpenKnowledgeRequest } from "@/lib/knowledge/requests";
import { timeLeft } from "@/lib/knowledge/waiting-time";
import { AnswerQuestion, AnswerResult, type AnswerDone } from "./answer-question";

/** Questions customers asked that the Agent's knowledge did not answer, each answered here or through the Assistant. */
export function KnowledgeQuestions({ slug, requests }: { slug: string; requests: OpenKnowledgeRequest[] | null }) {
  // Answers given on this page stay visible after the question leaves the list.
  const [done, setDone] = useState<AnswerDone[]>([]);
  const open = (requests ?? []).filter(request => !done.some(item => item.requestId === request.id));
  return <section className="learn-block" id="pyetjet" aria-labelledby="pyetjet-titulli">
    <h3 id="pyetjet-titulli">Pyetjet e klientëve {open.length ? <span className="learn-count">{open.length}</span> : null}</h3>
    {done.map(item => <AnswerResult key={item.requestId} slug={slug} done={item} />)}
    {requests === null ? <p className="muted-copy" role="alert">Pyetjet nuk u lexuan. Rifresko faqen.</p>
      : !open.length && !done.length ? <p className="muted-copy">Asnjë pyetje nuk pret përgjigjen tënde.</p>
      : <ul className="learn-proposals">{open.map(request => <QuestionCard key={request.id} slug={slug} request={request} onDone={item => setDone(list => [item, ...list])} />)}</ul>}
  </section>;
}

function QuestionCard({ slug, request, onDone }: { slug: string; request: OpenKnowledgeRequest; onDone: (done: AnswerDone) => void }) {
  const first = request.conversations[0];
  const left = request.conversations.map(chat => timeLeft(chat.deadline)).find(Boolean) ?? null;
  return <li className="learn-proposal is-open">
    <div className="learn-proposal-body question-card">
      <div className="question-card-head">
        <b>{request.question}</b>
        {left && <span className="wait-chip">{left}</span>}
      </div>
      {first && <p className="muted-copy question-card-who">
        {request.conversations.length > 1 ? `${request.conversations.length} klientë presin` : first.name ?? "Klienti"}
        {request.conversations.length === 1 && first.customerWords ? `: “${first.customerWords}”` : ""}
        {" · "}<Link className="inline-link" href={`/b/${slug}/inbox/${first.conversationId}`}>Biseda</Link>
      </p>}
      <AnswerQuestion slug={slug} requestId={request.id} question={request.question} candidates={request.candidates} onDone={onDone} />
    </div>
  </li>;
}
