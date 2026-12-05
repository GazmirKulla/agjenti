import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/dashboard/icon";
import s from "./card.module.css";

/** A Cilësimet section: icon and title, an optional line under them, then its rows. */
export function SettingsCard({ id, icon, image, title, description, action, children, body = false, collapsible = false, open = true }: {
  id: string; icon: string; title: string; description?: ReactNode; children: ReactNode;
  /** A control for the whole card (a button), at the right of the title. */
  action?: ReactNode;
  /** A partner's logo (a file under /public) shown instead of the icon. */
  image?: string;
  /** Free content (a form or an editor) instead of rows. */
  body?: boolean;
  /** The title opens and closes the card (a native <details>, no script); `open` is how it starts. */
  collapsible?: boolean; open?: boolean;
}) {
  const mark = image ? <span className={`${s.icon} ${s.logo}`} aria-hidden="true"><Image src={image} alt="" width={22} height={22} /></span>
    : <span className={s.icon} aria-hidden="true"><Icon name={icon} size={18} /></span>;
  if (collapsible) return <details className={`panel ${s.card} ${s.collapsible}`} open={open}>
    <summary className={s.head}>
      <h2 id={id}>{mark}{title}
        <span className={s.chevron} aria-hidden="true"><Icon name="chevron" size={18} /></span></h2>
      {description && <p>{description}</p>}
    </summary>
    <div className={body ? s.body : s.rows}>{children}</div>
  </details>;
  return <section className={`panel ${s.card}`} aria-labelledby={id}>
    <header className={s.head}>
      {action ? <div className={s.title}><h2 id={id}>{mark}{title}</h2>{action}</div> : <h2 id={id}>{mark}{title}</h2>}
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
