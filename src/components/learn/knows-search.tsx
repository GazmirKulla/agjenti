"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { Modal } from "@/components/modal/modal";
import { KnowledgeText } from "@/components/knowledge/knowledge-text";
import { addKnowledgeEntry, checkKnowledgeDraft, saveKnowledgeEntry } from "@/lib/knowledge/actions";
import { removeKnownItem } from "@/lib/knowledge/remove-known";
import type { KnownItem } from "@/lib/knowledge/known-item";
import type { LiveSource } from "@/lib/knowledge/live-source-model";
import { LiveSourceFields, liveSourceDraft, liveSourceField, type LiveRead } from "./live-source-fields";

export type KnowsType = "business" | "knowledge" | "catalog" | "calendar" | "rule" | "lesson";
export type KnowsDetail =
  | { kind: "knowledge"; id: string; title: string; body: string; format: string | null; active: boolean; updatedAt: string; evidence: string | null;
      liveSource: LiveSource | null; liveRead: LiveRead | null }
  | { kind: "lesson"; id: string; revision: number; instruction: string; customer: string; reply: string; href: string }
  | { kind: "profile"; lines: string[]; href: string }
  | { kind: "catalog"; id: string; url: string | null; description: string; use: string; href: string }
  | { kind: "instructions"; text: string; href: string }
  | { kind: "escalation"; on: boolean; href: string }
  | { kind: "link"; href: string; label: string; note: string };
export type KnowsRow = { key: string; icon: string; type: KnowsType; kind: string; title: string; source: string; text: string; used: boolean; note?: string; detail: KnowsDetail };

const filters: { id: KnowsType | "all"; label: string; icon: string }[] = [
  { id: "all", label: "Të gjitha", icon: "dashboard" },
  { id: "business", label: "Biznesi", icon: "store" },
  { id: "knowledge", label: "Njohuritë", icon: "knowledge" },
  { id: "catalog", label: "Katalogët dhe linket", icon: "link" },
  { id: "calendar", label: "Kalendari", icon: "calendar" },
  { id: "rule", label: "Rregullat", icon: "agents" },
  { id: "lesson", label: "Mësimet", icon: "chat" },
];
// Search is a find-in-list over what the owner sees (titles, sources, text): it never interprets a customer's words.
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sq");

type CheckWarning = { lines: { label: string; before: string; after: string }[]; notice: string };

/**
 * Before Ruaj: the text is compared with the active knowledge. Found matches wait for the owner (save anyway or edit);
 * nothing found, or a check that could not run, goes on to save. Returns false while a warning waits.
 */
async function checkBeforeSave(slug: string, draft: Parameters<typeof checkKnowledgeDraft>[1], warn: (warning: CheckWarning | null) => void) {
  const result = await checkKnowledgeDraft(slug, draft).catch(() => null);
  if (result && "status" in result && (result.status === "conflict" || result.status === "overlap")) { warn({ lines: result.lines, notice: result.notice }); return false; }
  return true;
}

/** The matches the check found, with the two ways on. */
function CheckPanel({ warning }: { warning: CheckWarning }) {
  return <div className="learn-check" role="alert">
    <p>{warning.notice}</p>
    <ul className="learn-modal-lines">{warning.lines.map((line, index) => <li key={index}><b>{line.before}</b><br /><span className="muted-copy">{line.after}</span></li>)}</ul>
  </div>;
}

/** What Fshi removes for each kind, or null when the item is a module or a setting edited in its own place. */
function removal(detail: KnowsDetail): { item: KnownItem; confirm: string } | null {
  switch (detail.kind) {
    case "knowledge": return { item: { kind: "knowledge", id: detail.id, stamp: detail.updatedAt }, confirm: "Agjenti nuk do ta dijë më. Mund ta kthesh te Historiku i ndryshimeve." };
    case "lesson": return { item: { kind: "lesson", id: detail.id, stamp: detail.revision }, confirm: "Agjenti nuk do ta përdorë më këtë mësim. Mund ta kthesh te Historiku i ndryshimeve." };
    default: return null;
  }
}

/** The opened item: what it says, its edit in place (knowledge) or the way to its editor, and Fshi with a confirmation. */
function KnownDetail({ slug, row, onDone }: { slug: string; row: KnowsRow; onDone: (message: string) => void }) {
  const router = useRouter();
  const detail = row.detail;
  const remove = removal(detail);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(detail.kind === "knowledge" ? { title: detail.title, body: detail.body, active: detail.active } : null);
  const [live, setLive] = useState(liveSourceDraft(detail.kind === "knowledge" ? detail.liveSource : null));
  const [requestId] = useState(() => crypto.randomUUID());
  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState<CheckWarning | null>(null);
  const edit = (next: NonNullable<typeof draft>) => { setDraft(next); setWarning(null); };

  async function run(task: () => Promise<{ error?: string; success?: string } | undefined | void>) {
    setBusy(true); setError("");
    const result = await task().catch(() => ({ error: "Veprimi nuk u krye. Provo përsëri." }));
    setBusy(false);
    if (result && "error" in result && result.error) { setError(result.error); return; }
    router.refresh();
    onDone(result && "success" in result && result.success ? result.success : "U ruajt.");
  }
  async function save(anyway = false) {
    if (detail.kind !== "knowledge" || !draft) return;
    const rewritten = draft.title.trim() !== detail.title.trim() || draft.body.trim() !== detail.body.trim();
    if (!anyway && draft.active && rewritten) {
      setChecking(true); setError("");
      const go = await checkBeforeSave(slug, { id: detail.id, updatedAt: detail.updatedAt, title: draft.title, body: draft.body, active: draft.active }, setWarning);
      setChecking(false);
      if (!go) return;
    }
    const form = new FormData();
    form.set("id", detail.id); form.set("updated_at", detail.updatedAt); form.set("request_id", requestId);
    form.set("title", draft.title); form.set("body", draft.body); if (draft.active) form.set("is_active", "on");
    const source = liveSourceField(live, detail.liveSource);
    if (source && "pending" in source) { setError("Shtyp “Gjej burimin” për burimin e ri para se të ruash, ose fike burimin e gjallë."); return; }
    if (source) form.set(source.name, source.value);
    void run(() => saveKnowledgeEntry(slug, form));
  }

  const footer = <div className="learn-modal-actions">
    {remove && (confirming
      ? <>
        <span className="learn-modal-confirm">{remove.confirm}</span>
        <button type="button" className="btn learn-modal-danger" disabled={busy} onClick={() => void run(() => removeKnownItem(slug, remove.item))}>{busy ? "Po fshihet…" : "Po, fshije"}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirming(false)}>Jo</button>
      </>
      : <button type="button" className="btn btn-ghost learn-modal-delete" disabled={busy} onClick={() => setConfirming(true)}><Icon name="trash" size={16} /> Fshi</button>)}
    {!confirming && <span className="learn-modal-spacer" />}
    {!confirming && detail.kind === "knowledge" && <>
      <Link className="btn btn-ghost" href={`/b/${encodeURIComponent(slug)}/agents/test?knowledge=${detail.id}`}>Provo me Agjentin</Link>
      {warning
        ? <><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setWarning(null)}>Ndrysho tekstin</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(true)}>{busy ? "Po ruhet…" : "Ruaj gjithsesi"}</button></>
        : <button type="button" className="btn btn-primary" disabled={busy || checking || !draft || draft.title.trim().length < 2 || draft.body.trim().length < 2} onClick={() => void save()}>{checking ? "Po kontrollohet…" : busy ? "Po ruhet…" : "Ruaj"}</button>}
    </>}
    {!confirming && detail.kind !== "knowledge" && "href" in detail && <Link className="btn btn-primary" href={detail.href}>{detail.kind === "link" ? detail.label : detail.kind === "catalog" ? "Menaxho përdorimin" : detail.kind === "profile" ? "Ndrysho te Biznesi" : detail.kind === "escalation" ? "Ndrysho rregullin" : "Ndrysho"}</Link>}
  </div>;

  return <>
    <div className="learn-modal-body">
      <p className="learn-modal-meta"><span className="learn-kind">{row.kind}</span> · {row.source} · <span className={`status-badge ${row.used ? "status-connected" : "status-paused"}`}>{row.used ? "Përdoret" : "Nuk përdoret"}</span></p>
      {detail.kind === "knowledge" && draft && <div className="grid gap-3">
        <label className="form-label">Titulli<input className="field" value={draft.title} maxLength={500} onChange={event => edit({ ...draft, title: event.target.value })} /></label>
        <label className="form-label">Përmbajtja<textarea className="field" rows={9} value={draft.body} maxLength={8000} onChange={event => edit({ ...draft, body: event.target.value })} />
          <small className="muted-copy">Listat me “- ”, hapat me “1. ”, tabelat me “| … |”. Agjenti i lexon siç i shkruan.</small></label>
        <label className="toggle-label knowledge-active-toggle">
          <span>Përdoret nga Agjenti<small>Ndezur: e lexon kur lidhet me pyetjen. Fikur: ruhet këtu, por Agjenti nuk e lexon.</small></span>
          <input type="checkbox" className="switch-input" checked={draft.active} onChange={event => edit({ ...draft, active: event.target.checked })} />
        </label>
        <LiveSourceFields slug={slug} draft={live} onChange={setLive} saved={detail.liveSource} read={detail.liveRead} />
        {detail.evidence && <details><summary className="muted-copy">Teksti në burim</summary><blockquote className="learn-quote">{detail.evidence}</blockquote></details>}
        {detail.format === "markdown" && <details><summary className="muted-copy">Si e lexon Agjenti</summary><KnowledgeText text={detail.body} format={detail.format} /></details>}
      </div>}
      {detail.kind === "lesson" && <div className="grid gap-2">
        {detail.instruction && <p className="learn-text">{detail.instruction}</p>}
        {detail.customer && <blockquote className="learn-quote"><small>Klienti</small>{detail.customer}</blockquote>}
        {detail.reply && <blockquote className="learn-quote"><small>Përgjigjja</small>{detail.reply}</blockquote>}
      </div>}
      {detail.kind === "profile" && <ul className="learn-modal-lines">{detail.lines.map(line => <li key={line}>{line}</li>)}</ul>}
      {detail.kind === "catalog" && <div className="grid gap-2">
        <p className="muted-copy">{detail.use}</p>
        {detail.url && <a className="inline-link" href={detail.url} target="_blank" rel="noreferrer">{detail.url.replace(/^https?:\/\//i, "")}</a>}
        {detail.description && <p className="learn-text">{detail.description}</p>}
      </div>}
      {detail.kind === "instructions" && (detail.text.trim() ? <p className="learn-text">{detail.text}</p> : <p className="muted-copy">Nuk ka udhëzime të shkruara.</p>)}
      {detail.kind === "instructions" && <p className="muted-copy">Udhëzimet janë një tekst i vetëm; ndrysho ose hiq pjesë prej tij te Si flet dhe kur thërret stafin.</p>}
      {detail.kind === "escalation" && <p className="muted-copy">{detail.on ? "Aktiv. Mund ta ndryshosh te Komunikimi dhe stafi." : "Agjenti nuk e thërret stafin. E ndez te Komunikimi dhe stafi."}</p>}
      {detail.kind === "link" && <p className="muted-copy">{detail.note}</p>}
      {warning && <CheckPanel warning={warning} />}
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>
    {footer}
  </>;
}

/** Shto njohuri: a new entry, in use at once. */
function AddKnowledge({ slug, onDone }: { slug: string; onDone: (message: string) => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [live, setLive] = useState(liveSourceDraft(null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const [warning, setWarning] = useState<CheckWarning | null>(null);
  const [checking, setChecking] = useState(false);
  const edit = (next: typeof draft) => { setDraft(next); setWarning(null); };
  async function add(anyway = false) {
    if (!anyway) {
      setChecking(true); setError("");
      const go = await checkBeforeSave(slug, { title: draft.title, body: draft.body, active: true }, setWarning);
      setChecking(false);
      if (!go) return;
    }
    const form = new FormData();
    form.set("title", draft.title); form.set("body", draft.body); form.set("request_id", requestId);
    const source = liveSourceField(live, null);
    if (source && "pending" in source) { setError("Shtyp “Gjej burimin” para se të shtosh njohurinë, ose fike burimin e gjallë."); return; }
    if (source) form.set(source.name, source.value);
    setBusy(true); setError("");
    const result = await addKnowledgeEntry(slug, form).catch(() => ({ error: "Njohuria nuk u shtua. Provo përsëri." }));
    setBusy(false);
    if ("error" in result && result.error) { setError(result.error); return; }
    router.refresh();
    onDone("success" in result && result.success ? result.success : "U shtua.");
  }
  return <>
    <div className="learn-modal-body grid gap-3">
      <label className="form-label">Titulli<input className="field" value={draft.title} maxLength={500} placeholder="p.sh. Dërgesa" onChange={event => edit({ ...draft, title: event.target.value })} /></label>
      <label className="form-label">Përmbajtja<textarea className="field" rows={8} value={draft.body} maxLength={8000} placeholder="Si e merr klienti porosinë, sa kushton dërgesa, sa zgjat…" onChange={event => edit({ ...draft, body: event.target.value })} /></label>
      <LiveSourceFields slug={slug} draft={live} onChange={setLive} />
      <p className="muted-copy">Agjenti e përdor sapo e shton. Mund ta fikësh më vonë.</p>
      {warning && <CheckPanel warning={warning} />}
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>
    <div className="learn-modal-actions"><span className="learn-modal-spacer" />
      {warning
        ? <><button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setWarning(null)}>Ndrysho tekstin</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void add(true)}>{busy ? "Po shtohet…" : "Shto gjithsesi"}</button></>
        : <button type="button" className="btn btn-primary" disabled={busy || checking || draft.title.trim().length < 2 || draft.body.trim().length < 2} onClick={() => void add()}>{checking ? "Po kontrollohet…" : busy ? "Po shtohet…" : "Shto njohurinë"}</button>}
    </div>
  </>;
}

/** One search over everything the agent reads; each row opens in a modal to view, edit or remove it. */
export function KnowsSearch({ slug, rows, open: initial, add = false }: { slug: string; rows: KnowsRow[]; open?: string; /** ?shto=1: the form for a new entry opens right away. */ add?: boolean }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<KnowsType | "all">("all");
  const [onlyUsed, setOnlyUsed] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(initial && rows.some(row => row.key === initial) ? initial : null);
  const [adding, setAdding] = useState(add);
  const [message, setMessage] = useState("");
  const index = useMemo(() => rows.map(row => ({ row, haystack: fold(`${row.kind} ${row.title} ${row.source} ${row.text}`) })), [rows]);
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const shown = index.filter(({ row, haystack }) => (type === "all" || row.type === type) && (!onlyUsed || row.used) && terms.every(term => haystack.includes(term))).map(item => item.row);
  const counts = Object.fromEntries(filters.map(filter => [filter.id, filter.id === "all" ? rows.length : rows.filter(row => row.type === filter.id).length]));
  const opened = rows.find(row => row.key === openKey) ?? null;
  const done = (text: string) => { setOpenKey(null); setAdding(false); setMessage(text); };
  return <>
    <div className="learn-search">
      <label className="learn-search-field">
        <Icon name="search" size={16} />
        <span className="sr-only">Kërko në atë që di Agjenti</span>
        <input className="field" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Kërko: dërgesa, orari, çmimi, kthimet…" />
      </label>
      <label className="learn-search-used"><input type="checkbox" checked={onlyUsed} onChange={event => setOnlyUsed(event.target.checked)} /> Vetëm çfarë përdoret</label>
      <button type="button" className="btn btn-primary" onClick={() => { setMessage(""); setAdding(true); }}><Icon name="plus" size={16} /> Shto njohuri</button>
    </div>
    <div className="learn-filters" role="group" aria-label="Lloji">
      {filters.filter(filter => filter.id === "all" || counts[filter.id]).map(filter => <button key={filter.id} type="button" aria-pressed={type === filter.id} onClick={() => setType(filter.id)}>
        <Icon name={filter.icon} size={14} />{filter.label} <span>{counts[filter.id]}</span>
      </button>)}
    </div>
    {message && <p className="knowledge-source-message" role="status">{message}</p>}
    {shown.length ? <ul className="learn-knows-list">
      {shown.map(row => <li key={row.key}>
        <button type="button" className="learn-knows-row" onClick={() => { setMessage(""); setOpenKey(row.key); }}>
          <span className="profile-group-icon" aria-hidden="true"><Icon name={row.icon} size={18} /></span>
          <span className="learn-knows-copy">
            <b>{row.title}</b>
            <small><span className="learn-kind">{row.kind}</span> · {row.source}{row.note ? ` · ${row.note}` : ""}</small>
          </span>
          <span className={`status-badge ${row.used ? "status-connected" : "status-paused"}`}>{row.used ? "Përdoret" : "Nuk përdoret"}</span>
          <span className="learn-knows-chevron" aria-hidden="true">›</span>
        </button>
      </li>)}
    </ul> : <p className="muted-copy learn-search-empty">Asgjë nuk përputhet me kërkimin. Nëse Agjenti duhet ta dijë, shtoje me “Shto njohuri” ose te <Link className="inline-link" href="?tab=burimet">Burimet</Link>.</p>}
    {opened && <Modal onClose={() => setOpenKey(null)} title={opened.title} size="md"><KnownDetail key={opened.key} slug={slug} row={opened} onDone={done} /></Modal>}
    {adding && <Modal onClose={() => setAdding(false)} title="Shto njohuri" size="md"><AddKnowledge slug={slug} onDone={done} /></Modal>}
  </>;
}
