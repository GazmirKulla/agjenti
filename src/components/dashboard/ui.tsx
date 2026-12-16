import Link from "next/link";
import { ORDER_STATUSES } from "@/lib/orders/status";
import { Icon } from "./icon";
/** The one way back to a parent page: an arrow and its name, small and above (or beside) the title. */
export function BackLink({ href, children, inline = false }: { href: string; children: React.ReactNode; inline?: boolean }) {
  return (
    <Link className={inline ? "back-link is-inline" : "back-link"} href={href}>
      <Icon name="arrow" size={15} style={{ transform: "scaleX(-1)" }} />
      <span>{children}</span>
    </Link>
  );
}
export function PageHeading({
  eyebrow,
  title,
  description,
  children,
  level = 1,
  hideTitle = false,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  children?: React.ReactNode;
  level?: 1 | 2;
  /** Pages the sidebar already names: the title stays for screen readers, only the actions show. */
  hideTitle?: boolean;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  if (hideTitle) {
    if (!children) return <Heading className="sr-only">{title}</Heading>;
    return (
      <div className="page-heading is-title-hidden">
        <Heading className="sr-only">{title}</Heading>
        {children}
      </div>
    );
  }
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <Heading>{title}</Heading>
        {description && <p className="page-description">{description}</p>}
      </div>
      {children}
    </div>
  );
}
export function StatCard({
  label,
  value,
  valueTitle,
  hint,
  icon,
  tone = "accent",
}: {
  label: string;
  value: string | number;
  valueTitle?: string;
  hint: string;
  icon: string;
  tone?: string;
}) {
  return (
    <div className="panel stat-card">
      <div className="stat-top">
        <span className={`icon-tile tone-${tone}`}>
          <Icon name={icon} size={25} />
        </span>
        <strong title={valueTitle}>{value}</strong>
      </div>
      <h2>{label}</h2>
      <p>{hint}</p>
    </div>
  );
}
/** An empty list or page, as on hPanel: a round icon, what is missing, and what to do about it. */
export function EmptyState({
  title,
  description,
  icon = "inbox",
  action,
}: {
  title: string;
  description: string;
  icon?: string;
  /** A link or button that fills the list or clears what hides it. */
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}
export function SectionTitle({
  title,
  href,
  action = "Shiko të gjitha",
}: {
  title: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {href && (
        <Link href={href}>
          {action}
          <Icon name="arrow" size={16} />
        </Link>
      )}
    </div>
  );
}
export const statusLabels: Record<string, string> = {
  active: "Në proces",
  paused: "E pauzuar",
  completed: "E përfunduar",
  // Order statuses come from their one definition (also what the Agent reads).
  ...Object.fromEntries(Object.entries(ORDER_STATUSES).map(([key, status]) => [key, status.label])),
  connected: "I lidhur",
  messages_off: "Lidhur, pa mesazhe",
  expired: "Ka skaduar",
  revoked: "Qasja u hoq",
  disconnected: "I shkëputur",
  manual: "Manual",
  linked: "I lidhur",
  owner: "Pronar",
  staff: "Staf",
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`status-badge status-${status}`}>
      {label ?? statusLabels[status] ?? status}
    </span>
  );
}
// Albanian short months, written here: a browser without Albanian data would otherwise show the English ones ("Dec").
const SHORT_MONTHS = ["jan", "shk", "mar", "pri", "maj", "qer", "korr", "gush", "sht", "tet", "nën", "dhj"];
function tiranaParts(value: string, time: boolean) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "numeric", year: "numeric", timeZone: "Europe/Tirane",
    ...(time ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const : {}),
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return { date: `${part("day")} ${SHORT_MONTHS[Number(part("month")) - 1]} ${part("year")}`, time: `${part("hour")}:${part("minute")}` };
}
/** A date in Tirana's time, the same on the server and in the browser; Albanian unless another locale is asked. */
export function formatDate(value: string | null, locale = "sq-AL") {
  if (!value) return "—";
  if (locale.startsWith("sq")) return tiranaParts(value, false).date;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Tirane" }).format(new Date(value));
}
/** Date and time in Tirana's time, the same on the server and in the browser (no hydration mismatch). */
export function formatDateTime(value: string | null, locale = "sq-AL") {
  if (!value) return "—";
  if (locale.startsWith("sq")) { const t = tiranaParts(value, true); return `${t.date}, ${t.time}`; }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Tirane",
  }).format(new Date(value));
}
export function money(value: number | null, currency = "ALL") {
  return value == null
    ? "—"
    : new Intl.NumberFormat("sq-AL", { style: "currency", currency }).format(
        value,
      );
}
