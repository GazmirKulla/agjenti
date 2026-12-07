"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { formatActivityTime } from "@/lib/integrations/activity-log";
import type { NoticeSubject } from "@/lib/conversations/notice-subject";
import { Icon } from "./icon";
import { NoticeAvatar } from "./notice-avatar";
import { useDashboardTranslator } from "./language";
import s from "./app-shell.module.css";

export type TopbarNotification = { id: string; title: string; detail: string | null; href: string | null; created_at: string; subject: NoticeSubject | null };

/** The bell in the top bar: the latest follow-up notices (the same ones Aktiviteti lists). It keeps no read state,
 * so it shows no unread count; with no notices the list says so. `null` means they could not be read. */
export function NotificationsMenu({ base, items, onNavigate }: {
  base: string; items: TopbarNotification[] | null; onNavigate: () => void;
}) {
  const t = useDashboardTranslator();
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => { setOpen(false); onNavigate(); };
  return <div ref={root} className={s.notifications} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="topbar-icon-button" aria-label={t("Njoftimet")} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(!open)}>
      <Icon name="bell" size={19} />
    </button>
    {open && <div id={id} role="region" aria-label={t("Njoftimet")} className={`${s.popover} ${s.popoverDown} ${s.notificationsPanel}`}>
      <div className={s.profileHeading}><strong>{t("Njoftimet")}</strong></div>
      {items === null ? <p role="alert">{t("Njoftimet nuk u ngarkuan.")}</p>
        : items.length === 0 ? <p className={s.notificationsEmpty}>{t("Nuk ke njoftime për momentin.")}</p>
        : <ul>{items.map(item => <li key={item.id}>
          <Link href={item.href || `${base}/activity`} onClick={close} title={item.detail ? `${item.title}\n${item.detail}` : item.title}>
            <NoticeAvatar subject={item.subject} />
            <span className={s.notificationText}>
              <strong>{item.subject?.name ?? item.title}</strong>
              {item.subject ? <span className={s.notificationWhat}>{item.title}</span> : item.detail && <span>{item.detail}</span>}
              <small>{formatActivityTime(item.created_at)}</small>
            </span>
          </Link>
        </li>)}</ul>}
      <Link className={s.notificationsAll} href={`${base}/activity`} onClick={close}>{t("Të gjitha te Aktiviteti")} <Icon name="arrow" size={15} /></Link>
    </div>}
  </div>;
}
