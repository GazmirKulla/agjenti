"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Icon } from "@/components/dashboard/icon";

export type KnowsType = "business" | "knowledge" | "catalog" | "calendar" | "rule" | "lesson";
export type KnowsRow = { key: string; icon: string; type: KnowsType; kind: string; title: string; source: string; text: string; used: boolean; href: string; edit: string; note?: string };

const filters: { id: KnowsType | "all"; label: string }[] = [
  { id: "all", label: "Të gjitha" }, { id: "business", label: "Biznesi" }, { id: "knowledge", label: "Njohuritë" }, { id: "catalog", label: "Katalogët dhe linket" },
  { id: "calendar", label: "Kalendari" }, { id: "rule", label: "Rregullat" }, { id: "lesson", label: "Mësimet" },
];
// Search is a find-in-list over what the owner sees (titles, sources, text): it never interprets a customer's words.
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sq");

/** One search over everything the agent reads, with the kind of each result, its source, whether it is used and where it is edited. */
export function KnowsSearch({ rows }: { rows: KnowsRow[] }) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<KnowsType | "all">("all");
  const [onlyUsed, setOnlyUsed] = useState(false);
  const index = useMemo(() => rows.map(row => ({ row, haystack: fold(`${row.kind} ${row.title} ${row.source} ${row.text}`) })), [rows]);
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const shown = index.filter(({ row, haystack }) => (type === "all" || row.type === type) && (!onlyUsed || row.used) && terms.every(term => haystack.includes(term))).map(item => item.row);
  const counts = Object.fromEntries(filters.map(filter => [filter.id, filter.id === "all" ? rows.length : rows.filter(row => row.type === filter.id).length]));
  return <>
    <div className="learn-search">
      <label className="learn-search-field">
        <Icon name="search" size={16} />
        <span className="sr-only">Kërko në atë që di Agjenti</span>
        <input className="field" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Kërko: dërgesa, orari, çmimi, kthimet…" />
      </label>
      <label className="learn-search-used"><input type="checkbox" checked={onlyUsed} onChange={event => setOnlyUsed(event.target.checked)} /> Vetëm çfarë përdoret</label>
    </div>
    <div className="learn-filters" role="group" aria-label="Lloji">
      {filters.filter(filter => filter.id === "all" || counts[filter.id]).map(filter => <button key={filter.id} type="button" aria-pressed={type === filter.id} onClick={() => setType(filter.id)}>
        {filter.label} <span>{counts[filter.id]}</span>
      </button>)}
    </div>
    {shown.length ? <ul className="learn-knows-list">
      {shown.map(row => <li key={row.key}>
        <span className="profile-group-icon" aria-hidden="true"><Icon name={row.icon} size={18} /></span>
        <div>
          <b>{row.title}</b>
          <small><span className="learn-kind">{row.kind}</span> · {row.source}{row.note ? ` · ${row.note}` : ""}</small>
        </div>
        <span className={`status-badge ${row.used ? "status-connected" : "status-paused"}`}>{row.used ? "Përdoret" : "Nuk përdoret"}</span>
        <Link className="btn btn-ghost" href={row.href}>{row.edit}</Link>
      </li>)}
    </ul> : <p className="muted-copy learn-search-empty">Asgjë nuk përputhet me kërkimin. Nëse Agjenti duhet ta dijë, shtoje te <Link className="inline-link" href="?tab=burimet">Burimet</Link> ose te Oferta.</p>}
  </>;
}
