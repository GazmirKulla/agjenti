"use client";
import { useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { findSourceForKnowledge } from "@/lib/knowledge/live-source-actions";
import { LIVE_SOURCE_AGES, type LiveSource } from "@/lib/knowledge/live-source-model";

export type LiveRead = { status: "pending" | "ok" | "failed"; readAt: string | null; error: string | null };
type Found = { source: LiveSource; why: string; value: string; evidence: string; date: string | null; ticket: string };
export type LiveSourceDraft = { on: boolean; purpose: string; maxAgeMinutes: number; found: Found | null };

const ages: Record<(typeof LIVE_SOURCE_AGES)[number], string> = { 60: "Çdo orë", 360: "Çdo 6 orë", 1440: "Çdo ditë", 10080: "Çdo javë" };
const when = (value: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Tirane" }).format(new Date(value));
const site = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

export const liveSourceDraft = (source: LiveSource | null): LiveSourceDraft =>
  source ? { on: true, purpose: source.purpose, maxAgeMinutes: source.maxAgeMinutes, found: null } : { on: false, purpose: "", maxAgeMinutes: 360, found: null };

/**
 * What Ruaj sends for the source: the ticket of a source just found, "null" to remove the saved one, nothing to keep
 * it. pending: the owner changed what is read (or how often) and has not found the source for it yet.
 */
export function liveSourceField(draft: LiveSourceDraft, saved: LiveSource | null): { name: "live_source_ticket" | "live_source"; value: string } | { pending: true } | null {
  if (!draft.on) return saved ? { name: "live_source", value: "null" } : null;
  if (draft.found) return { name: "live_source_ticket", value: draft.found.ticket };
  return saved && saved.purpose === draft.purpose.trim() && saved.maxAgeMinutes === draft.maxAgeMinutes ? null : { pending: true };
}

/**
 * Burim i gjallë: the owner says in words what the Agent reads and from whom ("kursi i euros te Iliria Exchange"); the
 * platform's web search chooses the page, and the server reads it and checks the value there before it can be saved.
 */
export function LiveSourceFields({ slug, draft, onChange, saved, read }: { slug: string; draft: LiveSourceDraft; onChange: (next: LiveSourceDraft) => void; saved?: LiveSource | null; read?: LiveRead | null }) {
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState("");
  const set = (next: Partial<LiveSourceDraft>) => { onChange({ ...draft, ...next, found: null }); setError(""); };
  async function find() {
    setFinding(true); setError("");
    const result = await findSourceForKnowledge(slug, { purpose: draft.purpose.trim(), maxAgeMinutes: draft.maxAgeMinutes })
      .catch(() => ({ error: "Kërkimi nuk u përfundua. Provo përsëri." }));
    setFinding(false);
    if ("error" in result && result.error) { setError(result.error); return; }
    onChange({ ...draft, found: result as Found });
  }
  const current = draft.found?.source ?? (saved && saved.purpose === draft.purpose.trim() ? saved : null);
  const pending = liveSourceField(draft, saved ?? null);
  return <div className="grid gap-2">
    <label className="toggle-label">
      <span>Burim i gjallë<small>Për një vlerë që ndryshon (kurs këmbimi, mot, orar): Agjenti e lexon nga burimi që përshkruan, jo nga teksti më sipër.</small></span>
      <input type="checkbox" className="switch-input" checked={draft.on} onChange={event => set({ on: event.target.checked })} />
    </label>
    {draft.on && <div className="grid gap-2">
      <label className="form-label">Çfarë lexon Agjenti dhe nga kush
        <input className="field" maxLength={300} placeholder="p.sh. kursi i euros te Iliria Exchange, ose kursi zyrtar i Bankës së Shqipërisë" value={draft.purpose} onChange={event => set({ purpose: event.target.value })} />
      </label>
      <label className="form-label">Rifreskohet
        <select className="field" value={draft.maxAgeMinutes} onChange={event => set({ maxAgeMinutes: Number(event.target.value) })}>
          {LIVE_SOURCE_AGES.map(age => <option key={age} value={age}>{ages[age]}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-ghost justify-self-start" disabled={finding || draft.purpose.trim().length < 3} onClick={() => void find()}>
        <Icon name="search" size={14} /> {finding ? "Po kërkohet dhe lexohet…" : current ? "Gjej përsëri" : "Gjej burimin"}
      </button>
      {current && <p className="muted-copy">Agjenti lexon nga: <b>{current.publisher ?? site(current.url)}</b> · <a className="inline-link" href={current.url} target="_blank" rel="noreferrer">{site(current.url)}</a></p>}
      {!draft.found && saved && current && read && <small className="muted-copy">{read.status === "ok" && read.readAt ? `Lexuar së fundi: ${when(read.readAt)}.`
        : read.status === "failed" ? "Leximi i fundit dështoi; provohet përsëri vetë. Mund ta gjesh përsëri burimin." : "Po pret leximin e parë."}</small>}
      {draft.found && <div className="grid gap-1" role="status">
        <small className="muted-copy">{draft.found.why}</small>
        <p><b>{draft.found.value}</b>{draft.found.date ? <small className="muted-copy"> · sipas faqes: {draft.found.date}</small> : null}</p>
        <blockquote className="learn-quote"><small>Nga faqja</small>{draft.found.evidence}</blockquote>
        <small className="muted-copy">Ruaj që ta përdorë. Agjenti ua jep klientëve me burimin dhe datën; llogaritjet (p.sh. euro në lekë) i bën serveri.</small>
      </div>}
      {pending && "pending" in pending && !finding && <small className="muted-copy">Shtyp “Gjej burimin” para se të ruash.</small>}
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>}
  </div>;
}
