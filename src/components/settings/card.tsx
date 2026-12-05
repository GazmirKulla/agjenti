import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/dashboard/icon";
import s from "./card.module.css";

/** A Cilësimet section: icon and title, an optional line under them, then its rows. */
export function SettingsCard({ id, icon, title, description, children, body = false, collapsible = false, open = true }: {
  id: string; icon: string; title: string; description?: ReactNode; children: ReactNode;
  /** Free content (a form or an editor) instead of rows. */
  body?: boolean;
  /** The title opens and closes the card (a native <details>, no script); `open` is how it starts. */
  collapsible?: boolean; open?: boolean;
}) {
  if (collapsible) return <details className={`panel ${s.card} ${s.collapsible}`} open={open}>
    <summary className={s.head}>
      <h2 id={id}><span className={s.icon} aria-hidden="true"><Icon name={icon} size={18} /></span>{title}
        <span className={s.chevron} aria-hidden="true"><Icon name="chevron" size={18} /></span></h2>
      {description && <p>{description}</p>}
    </summary>
    <div className={body ? s.body : s.rows}>{children}</div>
  </details>;
  return <section className={`panel ${s.card}`} aria-labelledby={id}>
    <header className={s.head}>
      <h2 id={id}><span className={s.icon} aria-hidden="true"><Icon name={icon} size={18} /></span>{title}</h2>
      {description && <p>{description}</p>}
    </header>
    <div className={body ? s.body : s.rows}>{children}</div>
  </section>;
}

/** One row of a card: label | value | action. With `href` the whole row opens that page. */
export function SettingsRow({ label, hint, children, action, href }: {
  label: string; hint?: ReactNode; children?: ReactNode; action?: ReactNode; href?: string;
}) {
  const content = <>
    <span className={s.label}>{label}{hint && <small>{hint}</small>}</span>
    <span className={s.value}>{children ?? (action ? null : "–")}</span>
    <span className={s.action}>{href ? <Icon name="arrow" size={16} /> : action}</span>
  </>;
  return href ? <Link href={href} className={`${s.row} ${s.link}`}>{content}</Link> : <div className={s.row}>{content}</div>;
}

/** The class a client row (a form or an upload) uses to sit in a card like SettingsRow. */
export const settingsRowClass = s.row;
export const settingsRowParts = { label: s.label, value: s.value, action: s.action };
