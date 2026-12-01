"use client";
import { useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { timeLeft } from "@/lib/knowledge/waiting-time";
import { AnswerQuestion, AnswerResult, type AnswerDone } from "./answer-question";

export type ConversationWait = { id: string; question: string; deadline: string | null };

/**
 * In the conversation, above the manual reply: the questions this customer waits on because the Agent did not know
 * them. The owner answers here and the Agent writes to the customer; staff can still write themselves below.
 * Always mounted, so the result stays after the page refreshes without the question.
 */
export function KnowledgeWait({ slug, waits }: { slug: string; waits: ConversationWait[] }) {
  const [done, setDone] = useState<AnswerDone[]>([]);
  const open = waits.filter(wait => !done.some(item => item.requestId === wait.id));
  if (!open.length && !done.length) return null;
  return <div className="knowledge-wait-list">
    {done.map(item => <AnswerResult key={item.requestId} slug={slug} done={item} />)}
    {open.map(wait => {
      const left = timeLeft(wait.deadline);
      return <section key={wait.id} className="knowledge-wait" aria-label="Agjenti pret përgjigjen tënde">
        <div className="knowledge-wait-head">
          <span><Icon name="clock" size={16} /> Agjenti pret përgjigjen tënde</span>
          {left && <span className="wait-chip">{left}</span>}
        </div>
        <p className="knowledge-wait-question">{wait.question}</p>
        <AnswerQuestion slug={slug} requestId={wait.id} question={wait.question} onDone={item => setDone(list => [item, ...list])} />
      </section>;
    })}
  </div>;
}
