"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { ParticipantAvatar } from "@/components/dashboard/participant-avatar";
import { money, statusLabels } from "@/components/dashboard/ui";
import { detectorLabels, isDetector, type AttentionDetail, type AttentionItem, type AttentionSnapshot, type Detector } from "@/lib/business-assistant/attention-model";
import "./attention.css";

type Choice = { state: "acknowledged" | "useful" | "snoozed" } | { state: "dismissed"; reason: "incorrect" | "not_important" };
type Group = Detector | "other";
const HOUR = 3_600_000;
/** Customers who wait first, then interest, orders and the rest; within a group the evidence order is kept. */
const groups: Group[] = ["unanswered_customer", "waiting_lead", "stalled_order", "other"];
const groupLabels: Record<Group, string> = { ...detectorLabels, other: "Të tjera" };
const groupOf = (item: AttentionItem): Group => isDetector(item.kind) ? item.kind : "other";
/** Where the objects outside the visible five are listed. */
const overflowPath: Record<Detector, string> = { waiting_lead: "/inbox?lead=waiting", unanswered_customer: "/inbox", stalled_order: "/orders" };
const otherIcon: Record<string, string> = { knowledge_review: "knowledge", knowledge_request: "knowledge", handoff: "chat", booking_sync: "booking",
  workflow: "workflows", agent_draft: "agents", operation_plan: "history", conversation: "spark" };

function waited(since: string, now: number) {
  const hours = Math.max(0, Math.floor((now - Date.parse(since)) / HOUR));
  return hours < 48 ? `${hours} orë` : `${Math.floor(hours / 24)} ditë`;
}
const dateOf = (value: string) => new Date(value).toLocaleString("sq-AL", { dateStyle: "short", timeStyle: "short" });
/** Hours left to answer inside the channel's 24-hour window. */
const hoursLeft = (since: string, now: number) => Math.max(0, Math.floor((Date.parse(since) + 24 * HOUR - now) / HOUR));
const basePath = (item: AttentionItem) => item.href.split("/").slice(0, 3).join("/");

/** The row's one line of context and its time, from the subject when it was read, else the item's own text. */
function summary(item: AttentionItem, now: number) {
  const subject = item.subject, since = item.evidence?.since;
  const order = subject?.order;
  const orderText = order && `Porosia #${order.number}${order.items ? ` · ${order.items} artikuj` : ""}${order.total != null ? ` · ${money(order.total, order.currency ?? "ALL")}` : ""}`;
  if (item.kind === "unanswered_customer") return { line: subject?.preview ? `“${subject.preview}”` : item.detail,
    meta: since ? `Pa përgjigje · pret ${waited(since, now)}` : item.title };
  if (item.kind === "waiting_lead") return { line: subject?.interest ?? (subject?.preview ? `“${subject.preview}”` : item.detail),
    meta: since ? `I interesuar · që nga ${dateOf(since)}` : item.title };
  if (item.kind === "stalled_order") return { line: orderText ?? item.detail,
    meta: `${order ? (statusLabels[order.status] ?? order.status) + " · " : ""}${since ? `pa ndryshim prej ${waited(since, now)}` : ""}` };
  return { line: item.detail, meta: "" };
}

function Avatar({ item, size }: { item: AttentionItem; size: number }) {
  if (item.subject) return <ParticipantAvatar name={item.subject.name} src={item.subject.avatarUrl} size={size} className="attention-avatar" />;
  return <span className="attention-avatar attention-avatar-icon" aria-hidden="true"><Icon name={isDetector(item.kind) ? "orders" : otherIcon[item.kind] ?? "info"} size={18} /></span>;
}

/** Reads the business's follow-ups while `active`, again on a change, on focus and when the page is shown. `done`
 * gets the snapshot, or null when it could not be read. */
function useAttentionReads(slug: string, active: boolean, refresh: number, done: (snapshot: AttentionSnapshot | null) => void) {
  const callback = useRef(done);
  useEffect(() => { callback.current = done; });
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let pending = false;
    const controller = new AbortController();
    async function read() {
      if (pending || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const response = await fetch(`/api/business-assistant/attention?slug=${encodeURIComponent(slug)}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (!response.ok) throw Error("unavailable");
        const data: AttentionSnapshot = await response.json();
        if (alive) callback.current(data);
      } catch { if (alive) callback.current(null); }
      finally { pending = false; }
    }
    const unsubscribe = subscribeChanges(["assistant", "inbox", "business", "discovery"], read, true);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    return () => { alive = false; controller.abort(); unsubscribe();
      document.removeEventListener("visibilitychange", read); window.removeEventListener("focus", read); };
  }, [slug, active, refresh]);
}

/** The Assistant's own unfinished plans, which it resumes; anything else, open in the business. */
const ownKinds: AttentionItem["kind"][] = ["conversation", "operation_plan"];

/** Words for what waits outside the Assistant: how many follow-ups, and how many customers wait for a reply. */
export function followUpSummary(snapshot: Pick<AttentionSnapshot, "items" | "more" | "counts">) {
  const others = snapshot.items.filter(item => !ownKinds.includes(item.kind));
  const total = others.length + Object.values(snapshot.more ?? {}).reduce((sum, count) => sum + (count ?? 0), 0);
  const waiting = snapshot.counts?.unanswered_customer ?? others.filter(item => item.kind === "unanswered_customer").length;
  if (!total) return null;
  return `${total} punë për t’u ndjekur${waiting ? ` · ${waiting === 1 ? "1 klient pret" : `${waiting} klientë presin`} përgjigje` : ""}`;
}

/**
 * The Assistant: its own unfinished plans to resume, and one line for the rest, which opens the list on Aktiviteti.
 * Nothing is recorded here: impressions and choices belong to the list where the items are gone through.
 */
export function AssistantFollowUps({ slug, active, onResume }: { slug: string; active: boolean; onResume: (conversationId: string) => void }) {
  const [snapshot, setSnapshot] = useState<{ slug: string; data: AttentionSnapshot } | null>(null);
  useAttentionReads(slug, active, 0, data => { if (data) setSnapshot({ slug, data }); });
  const data = active && snapshot?.slug === slug ? snapshot.data : null;
  if (!data) return null;
  const own = data.items.filter(item => ownKinds.includes(item.kind));
  const summary = followUpSummary(data);
  if (!own.length && !summary) return null;
  return <nav className="assistant-follow-ups" aria-label="Punët e hapura">
    {own.map(item => item.conversationId
      ? <button key={item.id} type="button" onClick={() => onResume(item.conversationId!)}><Icon name="history" size={16} /><span>Vazhdo: {item.title}</span></button>
      : <Link key={item.id} href={item.href}><Icon name="history" size={16} /><span>{item.title}</span></Link>)}
    {summary && <Link href={`/b/${encodeURIComponent(slug)}/activity`}><Icon name="bell" size={16} /><span>{summary}</span><Icon name="arrow" size={15} /></Link>}
  </nav>;
}

export function AssistantAttention({ slug, active, onResume }: {
  slug: string; active: boolean; onResume: (conversationId: string) => void;
}) {
  const [loaded, setLoaded] = useState<{slug: string; snapshot: AttentionSnapshot} | null>(null);
  const snapshot = loaded?.slug === slug ? loaded.snapshot : null;
  const impressions = useRef({ key: "", ids: new Set<string>() });
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Group | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wide, setWide] = useState(false);
  const [details, setDetails] = useState<Record<string, AttentionDetail | "loading" | "failed">>({});
  const section = useRef<HTMLElement>(null);
  const detailRegion = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const canGiveFeedback = snapshot?.canGiveFeedback !== false;

  /** Sends the owner's choice; the list is read again so a dismissed or snoozed item leaves it only once saved. */
  async function tell(item: AttentionItem, choice: Choice) {
    // Only a member's choices are recorded; a platform admin viewing the business sees the list without them.
    if (!canGiveFeedback) return;
    const body = JSON.stringify({ slug, sourceId: item.id, ...choice });
    // Opening an item is recorded on the way out, without holding the link.
    if (choice.state === "acknowledged") { void fetch("/api/business-assistant/attention", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {}); return; }
    setSaving(item.id); setFeedbackError(null);
    try {
      const response = await fetch("/api/business-assistant/attention", { method: "POST", body, headers: { "content-type": "application/json" } });
      if (!response.ok) setFeedbackError(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "Zgjedhja nuk u ruajt.");
      setRefresh(value => value + 1);
    } catch { setFeedbackError("Zgjedhja nuk u ruajt. Kontrollo lidhjen."); }
    finally { setSaving(null); }
  }
  useAttentionReads(slug, active, refresh, data => { setLoaded(data && { slug, snapshot: data }); setError(!data); setNow(Date.now()); });

  // Two panes once there is room for both; the list alone, then one item at a time, on a phone or in the side panel.
  useEffect(() => {
    const node = section.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 720));
    observer.observe(node);
    return () => observer.disconnect();
  }, [active]);

  const ordered = useMemo(() => (snapshot?.items ?? []).map((item, index) => ({ item, index }))
    .sort((a, b) => Number(b.item.severity === "urgent") - Number(a.item.severity === "urgent")
      || groups.indexOf(groupOf(a.item)) - groups.indexOf(groupOf(b.item)) || a.index - b.index).map(({ item }) => item), [snapshot]);
  const present = groups.filter(group => ordered.some(item => groupOf(item) === group));
  const visible = filter === "all" ? ordered : ordered.filter(item => groupOf(item) === filter);
  const index = visible.findIndex(item => item.id === selectedId);
  const selected = index >= 0 ? visible[index] : wide ? visible[0] ?? null : null;
  const position = selected ? visible.indexOf(selected) : -1;

  // Impressions: the rows on screen, once per item per day.
  useEffect(() => {
    if (!active || !snapshot || !canGiveFeedback || document.visibilityState !== "visible") return;
    const key = slug + ":" + new Date().toISOString().slice(0, 10);
    if (impressions.current.key !== key) impressions.current = { key, ids: new Set() };
    const sent = impressions.current.ids;
    const shown = visible.filter(item => isDetector(item.kind) && !sent.has(item.id)).map(item => item.id);
    if (!shown.length) return;
    shown.forEach(id => sent.add(id));
    void fetch("/api/business-assistant/attention", { method: "POST", keepalive: true,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, shown }) })
      .then(response => { if (!response.ok) shown.forEach(id => sent.delete(id)); })
      .catch(() => shown.forEach(id => sent.delete(id)));
  }, [active, slug, snapshot, canGiveFeedback, visible]);

  // The latest messages are read when an item is opened, once per list read.
  const detailKey = selected && isDetector(selected.kind) ? selected.id : null;
  const requested = useRef(new Set<string>());
  useEffect(() => {
    // A new read of the list reads the opened item's messages again, so a new message shows.
    requested.current = new Set(); setDetails({});
  }, [snapshot]);
  useEffect(() => {
    if (!detailKey || requested.current.has(detailKey)) return;
    requested.current.add(detailKey);
    setDetails(current => ({ ...current, [detailKey]: "loading" }));
    fetch(`/api/business-assistant/attention/detail?slug=${encodeURIComponent(slug)}&item=${encodeURIComponent(detailKey)}`,
      { cache: "no-store", signal: AbortSignal.timeout(15000) })
      .then(async response => { if (!response.ok) throw Error("unavailable"); return response.json() as Promise<AttentionDetail>; })
      .then(detail => setDetails(current => ({ ...current, [detailKey]: detail })))
      .catch(() => setDetails(current => ({ ...current, [detailKey]: "failed" })));
  }, [detailKey, snapshot, slug]);

  function open(item: AttentionItem | undefined) {
    if (!item) return;
    setSelectedId(item.id);
    // Beside the list the page stays where it is; alone (phone, side panel) the item scrolls into view.
    requestAnimationFrame(() => detailRegion.current?.focus({ preventScroll: wide }));
  }
  /** A choice moves on to the next item, so the list is gone through one by one. */
  function choose(item: AttentionItem, choice: Choice) {
    const next = visible[position + 1] ?? visible[position - 1];
    if (choice.state !== "useful") setSelectedId(next && next.id !== item.id ? next.id : null);
    else if (next) setSelectedId(next.id);
    void tell(item, choice);
  }
  function keys(event: KeyboardEvent) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") { event.preventDefault(); open(visible[position + 1]); }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") { event.preventDefault(); open(visible[position - 1]); }
    if (event.key === "Escape" && !wide) setSelectedId(null);
  }

  if (!active) return null;
  const more = Object.entries(snapshot?.more ?? {}).filter(([kind, count]) => isDetector(kind) && count > 0 && (filter === "all" || filter === kind)) as [Detector, number][];
  const base = `/b/${encodeURIComponent(slug)}`;
  return <section ref={section} className="assistant-attention attention-queue" aria-label="Punët për ndjekje">
    <header>
      <h2>Për t’u ndjekur{ordered.length > 0 && <span>{ordered.length}</span>}</h2>
      <button type="button" className="btn btn-ghost btn-small" onClick={() => setRefresh(value => value + 1)}><Icon name="refresh" size={16} />Rifresko</button>
    </header>
    {error ? <p role="status">Nuk u kontrolluan punët. Provo përsëri.</p> : !snapshot ? <p>Po kontrolloj punët e pambaruara…</p> : <>
      {ordered.length === 0 && !more.length && snapshot.unavailable.length === 0 && <p>Nuk u gjetën punë të hapura në burimet e kontrolluara.</p>}
      {present.length > 1 && <div className="record-chips" role="group" aria-label="Shfaq punët">
        <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Të gjitha <span>{ordered.length}</span></button>
        {present.map(group => <button key={group} type="button" aria-pressed={filter === group} onClick={() => setFilter(group)}>
          {groupLabels[group]} <span>{ordered.filter(item => groupOf(item) === group).length}</span></button>)}
      </div>}
      {(visible.length > 0 || more.length > 0) && <div className={`attention-queue-body${wide ? " is-wide" : ""}${selected ? " has-selection" : ""}`}>
        <ul className="attention-queue-list">
          {visible.map(item => {
            const { line, meta } = summary(item, now);
            return <li key={item.id}>
              <button type="button" className="attention-row" aria-current={selected?.id === item.id ? "true" : undefined} onClick={() => open(item)}>
                <Avatar item={item} size={36} />
                <span className="attention-row-text">
                  <span className="attention-row-head">
                    <strong>{item.subject?.name ?? item.title}</strong>
                    {item.subject?.username && <small>@{item.subject.username}</small>}
                    {item.severity === "urgent" && <em className="attention-urgent">{item.evidence ? `${hoursLeft(item.evidence.since, now)} orë mbeten` : "Urgjente"}</em>}
                  </span>
                  <span className="attention-row-line">{line}</span>
                  {meta && <small>{meta}</small>}
                </span>
              </button>
            </li>;
          })}
          {more.map(([kind, count]) => <li key={kind} className="attention-more">
            <Link href={base + overflowPath[kind]}>{count === 1 ? "1 tjetër" : `${count} të tjera`} · {detectorLabels[kind]} <Icon name="arrow" size={14} /></Link>
          </li>)}
        </ul>
        {selected && <div ref={detailRegion} className="attention-detail" tabIndex={-1} onKeyDown={keys} aria-label={`Puna ${position + 1} nga ${visible.length}`} role="region">
          <div className="attention-detail-nav">
            {!wide && <button type="button" className="btn btn-ghost btn-small" onClick={() => setSelectedId(null)}><Icon name="arrow" size={16} style={{ transform: "scaleX(-1)" }} />Lista</button>}
            <span>{position + 1} nga {visible.length}</span>
            <span className="attention-detail-step">
              <button type="button" className="btn btn-ghost btn-small" aria-label="E mëparshmja" disabled={position <= 0} onClick={() => open(visible[position - 1])}><Icon name="chevron" size={18} style={{ transform: "rotate(90deg)" }} /></button>
              <button type="button" className="btn btn-ghost btn-small" aria-label="Tjetra" disabled={position >= visible.length - 1} onClick={() => open(visible[position + 1])}><Icon name="chevron" size={18} style={{ transform: "rotate(-90deg)" }} /></button>
            </span>
          </div>
          <ItemDetail item={selected} detail={detailKey ? details[detailKey] : undefined} now={now} />
          <div className="attention-detail-actions">
            {selected.conversationId
              ? <button type="button" className="btn btn-primary" onClick={() => { void tell(selected, { state: "acknowledged" }); onResume(selected.conversationId!); }}>{selected.action}</button>
              : <Link className="btn btn-primary" href={selected.href} onClick={() => void tell(selected, { state: "acknowledged" })}>{selected.action}</Link>}
            {selected.kind === "stalled_order" && selected.subject?.conversationId &&
              <Link className="btn btn-ghost" href={`${basePath(selected)}/inbox/${encodeURIComponent(selected.subject.conversationId)}`} onClick={() => void tell(selected, { state: "acknowledged" })}>Hap bisedën</Link>}
            {canGiveFeedback && <button type="button" className="btn btn-ghost" disabled={saving === selected.id} onClick={() => choose(selected, { state: "snoozed" })}>Më kujto nesër</button>}
          </div>
          {snapshot.understanding && isDetector(selected.kind) && (selected.kind !== "stalled_order" || selected.subject?.conversationId) && <CaseUnderstanding key={selected.id} slug={slug} item={selected} />}
          {canGiveFeedback && <div className="attention-feedback" role="group" aria-label="A ishte e vlefshme kjo?">
            <span>A ishte e vlefshme?</span>
            {selected.feedback === "useful" ? <span>✓ E shënove të dobishme</span>
              : <button type="button" disabled={saving === selected.id} onClick={() => choose(selected, { state: "useful" })}>E dobishme</button>}
            <button type="button" disabled={saving === selected.id} onClick={() => choose(selected, { state: "dismissed", reason: "incorrect" })}>Nuk është e saktë</button>
            <button type="button" disabled={saving === selected.id} onClick={() => choose(selected, { state: "dismissed", reason: "not_important" })}>Nuk ka rëndësi</button>
          </div>}
        </div>}
      </div>}
      {feedbackError && <p role="alert">{feedbackError}</p>}
      {snapshot.unavailable.length > 0 && <p role="status">Kontroll i pjesshëm: nuk u lexuan {snapshot.unavailable.join(", ")}.</p>}
      {!canGiveFeedback && ordered.length > 0 && <p role="note">Vlerësimin e këtyre punëve e japin anëtarët e biznesit.</p>}
      <small>Kontroll automatik gjatë përdorimit. Propozimet kërkojnë konfirmimin tënd.</small>
    </>}
  </section>;
}

type Basis = { basis?: { ref: string; title: string }[] };
type Reading =
  | ({ outcome: "action_recommended"; action: { id: string; label: string; href: string }; reason: string; evidence: string } & Basis)
  | ({ outcome: "no_action_needed"; reason: string; evidence: string } & Basis)
  | ({ outcome: "insufficient_evidence"; reason: string; missing: string; evidence: string | null } & Basis)
  | ({ outcome: "unsupported_action"; reason: string; need: string; evidence: string } & Basis)
  | { outcome: "failed"; failure: string };
const outcomeTitles = {
  action_recommended: "Hapi i rekomanduar", no_action_needed: "Nuk duhet bërë asgjë tani",
  insufficient_evidence: "Biseda nuk mjafton për të kuptuar", unsupported_action: "Duhet diçka që nuk e ke si veprim këtu",
} as const;

/** "Kupto rastin" (switched on per business): what the conversation means and what to do; the owner opens any step. */
function CaseUnderstanding({ slug, item }: { slug: string; item: AttentionItem }) {
  const [state, setState] = useState<"idle" | "loading" | "error" | Reading>("idle");
  const read = async () => {
    setState("loading");
    try {
      const response = await fetch("/api/business-assistant/attention/understand", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, item: item.id }) });
      const body = response.ok ? await response.json() as { understanding: Reading } : null;
      setState(body?.understanding ?? "error");
    } catch { setState("error"); }
  };
  if (state === "idle" || state === "loading") return <div className="attention-understanding">
    <button type="button" className="btn btn-ghost" disabled={state === "loading"} onClick={() => void read()}>
      <Icon name="spark" size={16} />{state === "loading" ? "Po lexohet biseda…" : "Kupto rastin"}</button>
  </div>;
  if (state === "error" || state.outcome === "failed") return <div className="attention-understanding" role="status">
    <p>{typeof state === "object" && state.failure === "budget_exhausted" ? "U arrit kufiri ditor i leximeve për sot." : "Rasti nuk u lexua. Lista mbetet siç ishte."}</p>
    {!(typeof state === "object" && state.failure === "budget_exhausted") && <button type="button" className="btn btn-ghost btn-small" onClick={() => void read()}>Provo përsëri</button>}
  </div>;
  return <div className="attention-understanding" role="status">
    <strong>{outcomeTitles[state.outcome]}</strong>
    <p>{state.reason}</p>
    {state.evidence && <blockquote>«{state.evidence}»</blockquote>}
    {state.outcome === "insufficient_evidence" && <p><span>Mungon:</span> {state.missing}</p>}
    {state.outcome === "unsupported_action" && <p><span>Nevojitet:</span> {state.need}</p>}
    {!!state.basis?.length && <p><span>Bazuar te:</span> {state.basis.map(source => source.title).join(" · ")}</p>}
    {state.outcome === "action_recommended" && <Link className="btn btn-primary btn-small" href={state.action.href}>{state.action.label}</Link>}
    <small>Lexim automatik i bisedës: kontrolloje para se të veprosh.</small>
  </div>;
}

/** One item in full: who it is about, the latest messages, the interest and the order. */
function ItemDetail({ item, detail, now }: { item: AttentionItem; detail?: AttentionDetail | "loading" | "failed"; now: number }) {
  const subject = item.subject, since = item.evidence?.since;
  const context = item.kind === "unanswered_customer" && since
    ? `${detectorLabels.unanswered_customer} · pret ${waited(since, now)}, ${hoursLeft(since, now)} orë deri sa mbyllet afati 24-orësh`
    : item.kind === "waiting_lead" && since ? `${detectorLabels.waiting_lead} · që nga ${dateOf(since)}`
    : item.kind === "stalled_order" && since ? `${detectorLabels.stalled_order} · prej ${waited(since, now)}` : item.title;
  return <div className="attention-detail-body">
    <div className="attention-detail-who">
      <Avatar item={item} size={44} />
      <div>
        <strong>{subject?.name ?? item.title}</strong>
        {subject && <small>{[subject.username && `@${subject.username}`, subject.channel && subject.channel[0].toUpperCase() + subject.channel.slice(1)].filter(Boolean).join(" · ")}</small>}
        <small>{context}</small>
      </div>
    </div>
    {!isDetector(item.kind) && <p>{item.detail}</p>}
    {isDetector(item.kind) && <div className="attention-thread" aria-label="Mesazhet e fundit">
      {detail === "loading" || detail === undefined ? <small role="status">Po ngarkohen mesazhet…</small>
        : detail === "failed" ? <small role="status">Mesazhet nuk u ngarkuan. Hape bisedën për t’i parë.</small>
        : detail.messages.length === 0 ? <small>{item.kind === "stalled_order" ? "Porosia nuk ka bisedë të lidhur." : "Nuk ka mesazhe për të shfaqur."}</small>
        : detail.messages.map(message => <p key={message.id} className={`attention-message is-${message.from}`}>
          {message.deleted ? <em>Mesazh i fshirë</em> : message.text || (message.media ? <em>Foto ose skedar</em> : <em>Mesazh pa tekst</em>)}
          <time dateTime={message.at}>{message.from === "customer" ? "Klienti" : message.from === "staff" ? "Stafi" : "Agjenti"} · {dateOf(message.at)}</time>
        </p>)}
    </div>}
    {(subject?.interest || subject?.order) && <dl className="attention-facts">
      {subject.interest && <><dt>Interesi</dt><dd>{subject.interest}</dd></>}
      {subject.order && <><dt>Porosia</dt><dd>#{subject.order.number} · {statusLabels[subject.order.status] ?? subject.order.status}{subject.order.total != null && ` · ${money(subject.order.total, subject.order.currency ?? "ALL")}`}
        {detail && typeof detail === "object" && detail.order?.lines.length ? <span>{detail.order.lines.map(line => `${line.quantity} × ${line.name}`).join(", ")}</span> : null}</dd></>}
    </dl>}
  </div>;
}
