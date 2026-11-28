"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { Modal } from "@/components/modal/modal";
import { KnowledgeText } from "@/components/knowledge/knowledge-text";
import { addKnowledgeEntry, saveKnowledgeEntry } from "@/lib/knowledge/actions";
import { removeKnownItem } from "@/lib/knowledge/remove-known";
import type { KnownItem } from "@/lib/knowledge/known-item";

export type KnowsType = "business" | "knowledge" | "catalog" | "calendar" | "rule" | "lesson";
export type KnowsDetail =
  | { kind: "knowledge"; id: string; title: string; body: string; format: string | null; active: boolean; updatedAt: string; evidence: string | null }
  | { kind: "lesson"; id: string; revision: number; instruction: string; customer: string; reply: string; href: string }
  | { kind: "profile"; section: "identity" | "contacts" | "location" | "hours"; lines: string[]; stamp: string | null; href: string }
  | { kind: "catalog"; id: string; url: string | null; description: string; use: string; href: string }
  | { kind: "instructions"; text: string; href: string }
  | { kind: "escalation"; on: boolean; href: string }
  | { kind: "link"; href: string; label: string; note: string };
export type KnowsRow = { key: string; icon: string; type: KnowsType; kind: string; title: string; source: string; text: string; used: boolean; note?: string; detail: KnowsDetail };

const filters: { id: KnowsType | "all"; label: string }[] = [
  { id: "all", label: "Të gjitha" }, { id: "business", label: "Biznesi" }, { id: "knowledge", label: "Njohuritë" }, { id: "catalog", label: "Katalogët dhe linket" },
  { id: "calendar", label: "Kalendari" }, { id: "rule", label: "Rregullat" }, { id: "lesson", label: "Mësimet" },
];
// Search is a find-in-list over what the owner sees (titles, sources, text): it never interprets a customer's words.
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sq");

/** What Fshi removes for each kind, or null when the item is a module or a setting edited in its own place. */
function removal(detail: KnowsDetail): { item: KnownItem; confirm: string } | null {
  switch (detail.kind) {
    case "knowledge": return { item: { kind: "knowledge", id: detail.id, stamp: detail.updatedAt }, confirm: "Agjenti nuk do ta dijë më. Mund ta kthesh te Historiku i ndryshimeve." };
    case "lesson": return { item: { kind: "lesson", id: detail.id, stamp: detail.revision }, confirm: "Agjenti nuk do ta përdorë më këtë mësim. Mund ta kthesh te Historiku i ndryshimeve." };
    case "profile": return { item: { kind: "profile", section: detail.section, stamp: detail.stamp }, confirm: "Kjo pjesë e profilit zbrazet; Agjenti thotë se nuk e di. Mund ta kthesh te Historiku i ndryshimeve." };
    case "catalog": return { item: { kind: "catalog", id: detail.id }, confirm: "Linku ose dokumenti fshihet bashkë me leximin e tij. Kjo nuk kthehet." };
    case "escalation": return detail.on ? { item: { kind: "escalation" }, confirm: "Agjenti nuk do ta thërrasë më stafin kur klienti është i pakënaqur." } : null;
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
  const [requestId] = useState(() => crypto.randomUUID());

  async function run(task: () => Promise<{ error?: string; success?: string } | undefined | void>) {
    setBusy(true); setError("");
    const result = await task().catch(() => ({ error: "Veprimi nuk u krye. Provo përsëri." }));
    setBusy(false);
    if (result && "error" in result && result.error) { setError(result.error); return; }
    router.refresh();
    onDone(result && "success" in result && result.success ? result.success : "U ruajt.");
  }
  function save() {
    if (detail.kind !== "knowledge" || !draft) return;
    const form = new FormData();
    form.set("id", detail.id); form.set("updated_at", detail.updatedAt); form.set("request_id", requestId);
    form.set("title", draft.title); form.set("body", draft.body); if (draft.active) form.set("is_active", "on");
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
      <button type="button" className="btn btn-primary" disabled={busy || !draft || draft.title.trim().length < 2 || draft.body.trim().length < 2} onClick={save}>{busy ? "Po ruhet…" : "Ruaj"}</button>
    </>}
    {!confirming && detail.kind !== "knowledge" && "href" in detail && <Link className="btn btn-primary" href={detail.href}>{detail.kind === "link" ? detail.label : detail.kind === "catalog" ? "Hap" : "Ndrysho"}</Link>}
  </div>;

  return <>
    <div className="learn-modal-body">
      <p className="learn-modal-meta"><span className="learn-kind">{row.kind}</span> · {row.source} · <span className={`status-badge ${row.used ? "status-connected" : "status-paused"}`}>{row.used ? "Përdoret" : "Nuk përdoret"}</span></p>
      {detail.kind === "knowledge" && draft && <div className="grid gap-3">
        <label className="form-label">Titulli<input className="field" value={draft.title} maxLength={500} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label className="form-label">Përmbajtja<textarea className="field" rows={9} value={draft.body} maxLength={8000} onChange={event => setDraft({ ...draft, body: event.target.value })} />
          <small className="muted-copy">Listat me “- ”, hapat me “1. ”, tabelat me “| … |”. Agjenti i lexon siç i shkruan.</small></label>
        <label className="toggle-label knowledge-active-toggle">
          <span>Përdoret nga Agjenti<small>Ndezur: e lexon kur lidhet me pyetjen. Fikur: ruhet këtu, por Agjenti nuk e lexon.</small></span>
          <input type="checkbox" className="switch-input" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })} />
        </label>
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
      {detail.kind === "escalation" && <p className="muted-copy">{detail.on ? "Fshi e ndal: Agjenti nuk e kalon më bisedën te stafi." : "Agjenti nuk e thërret stafin. E ndez te Si flet dhe kur thërret stafin."}</p>}
      {detail.kind === "link" && <p className="muted-copy">{detail.note}</p>}
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>
    {footer}
  </>;
}

/** Shto njohuri: a new entry, in use at once. */
function AddKnowledge({ slug, onDone }: { slug: string; onDone: (message: string) => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  async function add() {
    const form = new FormData();
    form.set("title", draft.title); form.set("body", draft.body); form.set("request_id", requestId);
    setBusy(true); setError("");
    const result = await addKnowledgeEntry(slug, form).catch(() => ({ error: "Njohuria nuk u shtua. Provo përsëri." }));
    setBusy(false);
    if ("error" in result && result.error) { setError(result.error); return; }
    router.refresh();
    onDone("success" in result && result.success ? result.success : "U shtua.");
  }
  return <>
    <div className="learn-modal-body grid gap-3">
      <label className="form-label">Titulli<input className="field" value={draft.title} maxLength={500} placeholder="p.sh. Dërgesa" onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label className="form-label">Përmbajtja<textarea className="field" rows={8} value={draft.body} maxLength={8000} placeholder="Si e merr klienti porosinë, sa kushton dërgesa, sa zgjat…" onChange={event => setDraft({ ...draft, body: event.target.value })} /></label>
      <p className="muted-copy">Agjenti e përdor sapo e shton. Mund ta fikësh më vonë.</p>
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>
    <div className="learn-modal-actions"><span className="learn-modal-spacer" />
      <button type="button" className="btn btn-primary" disabled={busy || draft.title.trim().length < 2 || draft.body.trim().length < 2} onClick={() => void add()}>{busy ? "Po shtohet…" : "Shto njohurinë"}</button>
    </div>
  </>;
}

/** One search over everything the agent reads; each row opens in a modal to view, edit or remove it. */
export function KnowsSearch({ slug, rows, open: initial }: { slug: string; rows: KnowsRow[]; open?: string }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<KnowsType | "all">("all");
  const [onlyUsed, setOnlyUsed] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(initial && rows.some(row => row.key === initial) ? initial : null);
  const [adding, setAdding] = useState(false);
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
        {filter.label} <span>{counts[filter.id]}</span>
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
