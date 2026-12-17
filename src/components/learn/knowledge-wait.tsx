"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { timeLeft } from "@/lib/knowledge/waiting-time";
import { AnswerQuestion, AnswerResult, type AnswerDone } from "./answer-question";

import type { AnswerCandidate } from "@/lib/knowledge/answer-candidates";

export type ConversationWait = { id: string; question: string; deadline: string | null; candidates?: AnswerCandidate[] };

/** The ids of the outgoing messages the conversation shows now, given by the thread to its wait panel. */
export const ThreadOutbound = createContext<readonly string[]>([]);

/** How long a result stays after the Agent's message is in the thread, and at most while it is not. */
const AFTER_WRITTEN_MS = 5000;
const AT_MOST_MS = 120_000;

type Answered = AnswerDone & { outboundBefore: readonly string[] };

/**
 * In the conversation, above the manual reply: the questions this customer waits on because the Agent did not know
 * them. The owner answers here and the Agent writes to the customer; staff can still write themselves below.
 * The result of an answer closes itself once the Agent's message is in the thread (or after two minutes); a result
 * that asks staff to write themselves (past the 24 hours) stays until it is closed.
 */
export function KnowledgeWait({ slug, conversationId, waits }: { slug: string; conversationId: string; waits: ConversationWait[] }) {
  const outbound = useContext(ThreadOutbound);
  const [done, setDone] = useState<Answered[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const open = waits.filter(wait => !done.some(item => item.requestId === wait.id));
  const shown = done.filter(item => !closed.includes(item.requestId));
  if (!open.length && !shown.length) return null;
  const close = (requestId: string) => setClosed(list => [...list, requestId]);
  return <div className="knowledge-wait-list">
    {shown.map(item => <ConversationResult key={item.requestId} slug={slug} conversationId={conversationId} item={item}
      written={outbound.some(id => !item.outboundBefore.includes(id))} onClose={() => close(item.requestId)} />)}
    {open.map(wait => {
      const left = timeLeft(wait.deadline);
      return <section key={wait.id} className="knowledge-wait" aria-label="Agjenti pret përgjigjen tënde">
        <div className="knowledge-wait-head">
          <span><Icon name="clock" size={16} /> Agjenti pret përgjigjen tënde</span>
          {left && <span className="wait-chip">{left}</span>}
        </div>
        <p className="knowledge-wait-question">{wait.question}</p>
        <AnswerQuestion slug={slug} requestId={wait.id} question={wait.question} candidates={wait.candidates} onDone={item => setDone(list => [{ ...item, outboundBefore: outbound }, ...list])} />
      </section>;
    })}
  </div>;
}

function ConversationResult({ slug, conversationId, item, written, onClose }: { slug: string; conversationId: string; item: Answered; written: boolean; onClose: () => void }) {
  // Staff must write themselves (past the 24 hours): that note stays until it is closed.
  const staysOpen = !item.dismissed && item.chats.some(chat => !chat.written);
  useEffect(() => {
    if (staysOpen) return;
    const timer = setTimeout(onClose, written ? AFTER_WRITTEN_MS : AT_MOST_MS);
    return () => clearTimeout(timer);
  }, [staysOpen, written, onClose]);
  return <AnswerResult slug={slug} done={item} here={conversationId} written={written} onClose={onClose} />;
}
