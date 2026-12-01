import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { listOpenKnowledgeRequests } from "@/lib/knowledge/requests";
import { timeAgo, timeLeft } from "@/lib/knowledge/waiting-time";
import "./waiting.css";

/**
 * Kreu: the customers who wait for the owner because the Agent did not know the answer, at the top while there are
 * any. Each opens the conversation, where the answer is written. A read that fails shows nothing here: the questions
 * stay in Mëso Agjentin → Për shqyrtim and in the Assistant's list.
 */
export async function HomeWaiting({ businessId, base }: { businessId: string; base: string }) {
  const requests = await listOpenKnowledgeRequests(businessId).catch(() => null);
  const rows = (requests ?? []).flatMap(request => request.conversations.map(chat => ({ request, chat, left: timeLeft(chat.deadline) })))
    .filter(row => row.left).sort((a, b) => Date.parse(a.chat.deadline!) - Date.parse(b.chat.deadline!));
  if (!rows.length) return null;
  return <section className="home-waiting" aria-labelledby="home-waiting-title">
    <h2 id="home-waiting-title"><Icon name="clock" size={16} /> Pret përgjigjen tënde</h2>
    <ul>
      {rows.slice(0, 5).map(({ request, chat, left }) => <li key={`${request.id}:${chat.conversationId}`}>
        <span className="home-waiting-text">
          <b>{request.question}</b>
          <span>{chat.name ?? "Klienti"} · {timeAgo(chat.askedAt)}</span>
        </span>
        <span className="wait-chip">{left}</span>
        <Link className="btn btn-primary" href={`${base}/inbox/${chat.conversationId}`}>Përgjigju</Link>
      </li>)}
    </ul>
    {rows.length > 5 && <Link className="inline-link" href={`${base}/agents/learn?tab=shqyrtim#pyetjet`}>Të gjitha ({rows.length})</Link>}
  </section>;
}
