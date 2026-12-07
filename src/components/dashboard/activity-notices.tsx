import Link from "next/link";
import type { NoticeSubject } from "@/lib/conversations/notice-subject";
import { formatActivityTime } from "@/lib/integrations/activity-log";
import { NoticeAvatar } from "./notice-avatar";
import "./activity.css";

type Notice = { id: string; title: string; detail: string | null; href: string | null; created_at: string; subject: NoticeSubject | null };

/**
 * Aktiviteti's follow-up notices. A customer's notice leads with who and where (from the conversation it opens), then
 * what happened; a general notice with its title and detail. The full text stays in the tooltip and in what the row opens.
 */
export function ActivityNotices({ slug, notices }: { slug: string; notices: Notice[] }) {
  return <ul className="activity-notices">{notices.map(notice => <li key={notice.id}>
    <Link href={notice.href || `/b/${slug}/activity`} title={notice.detail ? `${notice.title}\n${notice.detail}` : notice.title}>
      <NoticeAvatar subject={notice.subject} />
      <span className="activity-notice-text">
        <strong>{notice.subject?.name ?? notice.title}</strong>
        {notice.subject ? <span className="is-what">{notice.title}</span> : notice.detail && <span>{notice.detail}</span>}
      </span>
      <time dateTime={notice.created_at}>{formatActivityTime(notice.created_at)}</time>
    </Link>
  </li>)}</ul>;
}
