"use client";
import { useDashboardTranslator } from "@/components/dashboard/language";
import Link from "next/link";
import { useState } from "react";
import { Icon } from "./icon";
import { leadFilterLabels, type LeadFilter } from "@/lib/leads/model";
import { ParticipantAvatar } from "./participant-avatar";
import "@/components/learn/waiting.css";
export type InboxSignals = {
  phone: boolean;
  email: boolean;
  orders: number;
  lead: "new" | "contacted" | "won" | "lost" | null;
  customer: boolean;
};
export type InboxRow = {
  channel?: string;
  id: string;
  status: string;
  name: string;
  preview: string | null;
  unread: number;
  /** Null when the server could not tell; the unread count is shown instead. */
  awaitingReply?: boolean | null;
  signals?: InboxSignals | null;
  avatarUrl?: string | null;
};
const leadLabels = { new: "Lead i ri", contacted: "Lead në kontakt", won: "Lead i fituar", lost: "Lead i humbur" } as const;

/** Compact, server-computed markers of what the business already has from this conversation. */
function RowSignals({ signals }: { signals: InboxSignals }) {
  const t = useDashboardTranslator();
  const items: { key: string; icon: string; label: string; text?: string; tone?: string }[] = [];
  if (signals.phone) items.push({ key: "phone", icon: "phone", label: t("Ka numër telefoni") });
  if (signals.email) items.push({ key: "email", icon: "mail", label: t("Ka email") });
  if (signals.orders > 0)
    items.push({ key: "orders", icon: "cart", label: `${t("Porosi")}: ${signals.orders}`, text: String(signals.orders), tone: "good" });
  if (signals.lead) items.push({ key: "lead", icon: "lead", label: t(leadLabels[signals.lead]), tone: signals.lead === "new" ? "warn" : undefined });
  if (signals.customer) items.push({ key: "customer", icon: "customers", label: t("Klient i regjistruar") });
  if (!items.length) return null;
  return (
    <span className="inbox-row-signals" role="list" aria-label={t("Të dhënat e bisedës")}>
      {items.map((item) => (
        <span key={item.key} role="listitem" className={`inbox-signal ${item.tone ?? ""}`} title={item.label} aria-label={item.label}>
          <Icon name={item.icon} size={12} />
          {item.text && <span aria-hidden="true">{item.text}</span>}
        </span>
      ))}
    </span>
  );
}
export function InboxList({
  rows: firstPage,
  next: firstNext = null,
  slug,
  selected,
  channels,
  lead = null,
  waiting = [],
}: {
  /** Conversations whose customer waits for the owner's answer to a question the Agent did not know. */
  waiting?: string[];
  /** Server-side filter by lead; the rows are already only those conversations. */
  lead?: LeadFilter | null;
  rows: InboxRow[];
  /** Reads the conversations after the first page; null when there are none. */
  next?: string | null;
  slug: string;
  selected?: string;
  channels: { channel: "instagram" | "whatsapp"; connected: boolean; status: string }[];
}) {
  const t = useDashboardTranslator();
  // Older pages the owner loaded; the first page refreshes from the server on its own.
  const [more, setMore] = useState<{ rows: InboxRow[]; next: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const known = new Set(firstPage.map((row) => row.id));
  const rows = [...firstPage, ...(more?.rows ?? []).filter((row) => !known.has(row.id))];
  const next = more ? more.next : firstNext;
  async function loadMore() {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const res = await fetch(`/api/mobile/inbox?slug=${encodeURIComponent(slug)}&before=${encodeURIComponent(next)}${lead ? `&lead=${lead}` : ""}`);
      const json = (await res.json()) as { conversations?: InboxRow[]; next?: string | null };
      if (!res.ok || !Array.isArray(json.conversations)) throw new Error("load");
      setMore((current) => ({ rows: [...(current?.rows ?? []), ...json.conversations!], next: json.next ?? null }));
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }
  // Older servers (or a failed signals read) give no reply state: fall back to the unread count.
  const awaiting = (row: InboxRow) => row.awaitingReply ?? row.unread > 0;
  const [channel, setChannel] = useState<"instagram" | "whatsapp" | null>(null);
  const channelRows = channel === null ? rows : rows.filter(row => (row.channel ?? "instagram") === channel);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const waits = new Set(waiting);
  const waitingCount = channelRows.filter(row => waits.has(row.id)).length;
  const filtered = channelRows.filter(
    (r) =>
      (filter === "all" ||
        (filter === "owner" ? waits.has(r.id) : filter === "awaiting" ? awaiting(r) : r.status === filter)) &&
      `${r.name} ${r.preview ?? ""}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  return (
    <aside className="panel inbox-list">
      <nav className="inbox-channels" aria-label={t("Filtro bisedat sipas kanalit")}>
        {channels.map(item => {
          const name = item.channel === "instagram" ? "Instagram" : "WhatsApp";
          const label = `${name}: ${item.status}`;
          const content = <><Icon name={item.channel} size={16} /><span>{name}</span></>;
          return item.connected ? <button key={item.channel} type="button"
            className={`inbox-channel ${item.channel}`} aria-label={`${label}. ${channel === item.channel ? t("Shfaq të gjitha kanalet") : `${t("Filtro")} ${name}`}`} title={channel === item.channel ? t("Kliko përsëri për të gjitha bisedat") : label}
            aria-pressed={channel === item.channel} onClick={() => setChannel(current => current === item.channel ? null : item.channel)}>{content}</button>
            : <Link key={item.channel} href={`/b/${slug}/integrations`}
              className="inbox-channel inactive" aria-label={`${label}. ${t("Hap integrimet")}`} title={`${label}. ${t("Hap integrimet")}`}>{content}</Link>;
        })}
      </nav>
      {/* Leads are a state of the conversation: this filter replaces the old Leads page. */}
      <div className="inbox-filters inbox-lead-filters">
        <Link href={lead === "open" ? `/b/${slug}/inbox` : `/b/${slug}/inbox?lead=open`} aria-pressed={lead === "open" || lead === "waiting"}
          aria-label={lead ? t("Shfaq të gjitha bisedat") : t("Të interesuar")}>
          <Icon name="lead" size={14} /> {lead ? t(leadFilterLabels[lead]) : t("Të interesuar")}{lead && <span aria-hidden="true"> ×</span>}
        </Link>
        {lead === "open" && <Link href={`/b/${slug}/inbox?lead=waiting`}>{t("Pa përgjigje")}</Link>}
      </div>
      <div className="inbox-filters">
        {[
          ["all", t("Të gjitha")],
          ...(waitingCount ? [["owner", `${t("Pret ty")} · ${waitingCount}`]] : []),
          ["awaiting", t("Pa përgjigje")],
          ["active", t("Në proces")],
          ["completed", t("Të mbyllura")],
        ].map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="record-search">
        <Icon name="search" size={17} />
        <input
          aria-label={t("Kërko në biseda")}
          placeholder={t("Kërko në biseda…")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="inbox-rows">
        {filtered.map((r) => (
          <div key={r.id} className={`inbox-row ${selected === r.id ? "selected" : ""}`}>
            <ParticipantAvatar name={r.name} src={r.avatarUrl} size={35} />
            <Link
              prefetch={false}
              href={`/b/${slug}/inbox/${r.id}`}
              aria-current={selected === r.id ? "page" : undefined}
              className="inbox-row-link"
            >
              <span className="inbox-row-copy">
                <strong>{r.name}</strong>
                <small className="inbox-row-channel"><Icon name={r.channel === "whatsapp" ? "whatsapp" : "instagram"} size={14} />{r.channel === "whatsapp" ? "WhatsApp" : "Instagram"}</small>
                <small>{r.preview || t("Pa mesazh")}</small>
                {r.signals && <RowSignals signals={r.signals} />}
                {waits.has(r.id) && <span className="wait-chip inbox-row-wait">{t("Pret ty")}</span>}
              </span>
              {r.awaitingReply === true ? (
                <span className="awaiting-badge" title={t("Klienti pret përgjigje")} aria-label={t("Klienti pret përgjigje")}>
                  <Icon name="reply" size={12} />
                </span>
              ) : r.awaitingReply == null && r.unread > 0 ? (
                <span className="unread-badge">{r.unread}</span>
              ) : null}
            </Link>
          </div>
        ))}
        {!filtered.length && (
          <p className="muted-copy p-5">{t("Nuk ka biseda për këtë filtër.")}</p>
        )}
        {next && (
          <button type="button" className="btn btn-ghost inbox-load-more" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? t("Duke ngarkuar…") : moreError ? t("Provo përsëri") : t("Ngarko më shumë biseda")}
          </button>
        )}
      </div>
      <p className="inbox-list-foot">{channelRows.length} {t("biseda të fundit")}</p>
    </aside>
  );
}
