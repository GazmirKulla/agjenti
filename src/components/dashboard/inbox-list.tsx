"use client";
import { useDashboardTranslator } from "@/components/dashboard/language";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { InboxFilter } from "@/lib/conversations/inbox-filters";
import { Icon } from "./icon";
import { ParticipantAvatar } from "./participant-avatar";
import "@/components/learn/waiting.css";
export type InboxSignals = {
  phone: boolean;
  email: boolean;
  orders: number;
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

type Page = { rows: InboxRow[]; next: string | null };
const filterView: Record<InboxFilter, { label: string; icon: string }> = {
  owner: { label: "Pret ty", icon: "clock" },
  awaiting: { label: "Pa përgjigje", icon: "reply" },
  orders: { label: "Me porosi", icon: "cart" },
  lead: { label: "Lanë numër, pa porosi", icon: "phone" },
  contact: { label: "Me kontakt", icon: "phone" },
};

/** Compact, server-computed markers of what the business already has from this conversation. */
function RowSignals({ signals }: { signals: InboxSignals }) {
  const t = useDashboardTranslator();
  const items: { key: string; icon: string; label: string; text?: string; tone?: string }[] = [];
  if (signals.phone) items.push({ key: "phone", icon: "phone", label: t("Ka numër telefoni") });
  if (signals.email) items.push({ key: "email", icon: "mail", label: t("Ka email") });
  if (signals.orders > 0)
    items.push({ key: "orders", icon: "cart", label: `${t("Porosi")}: ${signals.orders}`, text: String(signals.orders), tone: "good" });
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
  waiting = [],
  filters = ["awaiting"],
}: {
  /** The filters that fit what this business sells. */
  filters?: InboxFilter[];
  /** Conversations whose customer waits for the owner's answer to a question the Agent did not know. */
  waiting?: string[];
  rows: InboxRow[];
  /** Reads the conversations after the first page; null when there are none. */
  next?: string | null;
  slug: string;
  selected?: string;
  channels: { channel: "instagram" | "whatsapp"; connected: boolean; status: string }[];
}) {
  const t = useDashboardTranslator();
  const [channel, setChannel] = useState<"instagram" | "whatsapp" | null>(null);
  const [filter, setFilter] = useState<InboxFilter | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim().length >= 2 ? query.trim() : ""), 300);
    return () => clearTimeout(timer);
  }, [query]);
  // The server narrows all conversations, not only the loaded ones; with nothing chosen the page's own rows show.
  const view = new URLSearchParams({ ...(filter ? { filter } : {}), ...(channel ? { channel } : {}), ...(search ? { q: search } : {}) }).toString();
  const [narrowed, setNarrowed] = useState<({ view: string } & (Page | { failed: true })) | null>(null);
  const [attempt, setAttempt] = useState(0);
  async function read(params: string): Promise<Page> {
    const res = await fetch(`/api/mobile/inbox?slug=${encodeURIComponent(slug)}&${params}`);
    const json = (await res.json()) as { conversations?: InboxRow[]; next?: string | null };
    if (!res.ok || !Array.isArray(json.conversations)) throw new Error("load");
    return { rows: json.conversations, next: json.next ?? null };
  }
  // Read again when the server sends new rows (a message arrived), so a filtered list stays current too.
  useEffect(() => {
    if (!view) return;
    let stale = false;
    read(view).then(
      page => { if (!stale) setNarrowed({ view, ...page }); },
      () => { if (!stale) setNarrowed(current => current?.view === view && "rows" in current ? current : { view, failed: true }); },
    );
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read depends only on the slug
  }, [view, firstPage, slug, attempt]);
  const shown = !view ? { rows: firstPage, next: firstNext } : narrowed?.view === view ? narrowed : null;
  const failed = shown !== null && "failed" in shown;
  const first: Page = shown && "rows" in shown ? shown : { rows: [], next: null };
  // Older pages the owner loaded for this view; its first page refreshes on its own.
  const [older, setOlder] = useState<({ view: string } & Page) | null>(null);
  const more = older?.view === view ? older : null;
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const known = new Set(first.rows.map((row) => row.id));
  const rows = [...first.rows, ...(more?.rows ?? []).filter((row) => !known.has(row.id))];
  const next = more ? more.next : first.next;
  async function loadMore() {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const page = await read(`${view ? `${view}&` : ""}before=${encodeURIComponent(next)}`);
      setOlder((current) => ({ view, rows: [...(current?.view === view ? current.rows : []), ...page.rows], next: page.next }));
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }
  const waits = new Set(waiting);
  const options: { id: InboxFilter | null; label: string; icon: string; count?: number }[] = [
    { id: null, label: "Të gjitha", icon: "inbox" },
    ...[...(waiting.length || filter === "owner" ? ["owner" as const] : []), ...filters].map(id => ({ id, ...filterView[id], ...(id === "owner" ? { count: waiting.length } : {}) })),
  ];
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
      <div className="inbox-filters" role="group" aria-label={t("Filtro bisedat")}>
        {options.map((option) => (
          <button type="button" key={option.id ?? "all"} aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>
            <Icon name={option.icon} size={16} />
            <span>{t(option.label)}{option.count ? ` · ${option.count}` : ""}</span>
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
      <div className="inbox-rows" aria-busy={shown === null}>
        {rows.map((r) => (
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
        {failed ? (
          <div className="p-5">
            <p className="muted-copy mb-3" role="alert">{t("Bisedat nuk u ngarkuan.")}</p>
            <button type="button" className="btn btn-ghost" onClick={() => { setNarrowed(null); setAttempt(n => n + 1); }}>{t("Provo përsëri")}</button>
          </div>
        ) : !rows.length && (
          <p className="muted-copy p-5" role="status">{t(shown === null ? "Duke ngarkuar…" : !view ? "Nuk ka ende biseda." : next ? "Asnjë në bisedat e fundit. Kërko edhe te më të vjetrat." : "Nuk ka biseda për këtë filtër.")}</p>
        )}
        {next && (
          <button type="button" className="btn btn-ghost inbox-load-more" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? t("Duke ngarkuar…") : moreError ? t("Provo përsëri") : t("Ngarko më shumë biseda")}
          </button>
        )}
      </div>
      <p className="inbox-list-foot">{rows.length} {t(rows.length === 1 ? "bisedë e shfaqur" : "biseda të shfaqura")}</p>
    </aside>
  );
}
