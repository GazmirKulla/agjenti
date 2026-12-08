"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { ProposedAction } from "./proposed-action";
import { albanianDate } from "@/lib/dates/albanian-date";
import type { LearningNote, LearningView, NoteDecision } from "@/lib/business-assistant/learning-service";
import type { ExperienceFact } from "@/lib/business-assistant/experience";
import type { ConsolidationItem } from "@/lib/knowledge/consolidation";
import "./attention.css";

/**
 * "Mësimet" on Aktiviteti (Phase 6): what the business's own history shows (counted by code, never a claim of cause),
 * what the memory check found (exact duplicates, entries their source no longer shows, conflicts the knowledge review
 * found), and the weekly reflection's notes, each marked fact, observation, hypothesis, lesson or proposed change.
 * Nothing here changes the business: a proposed change becomes a proposal the owner approves like any other.
 * Hidden entirely while the business does not have it.
 */
const KIND_TEXT: Record<LearningNote["kind"], string> = {
  fact: "Fakt", observation: "Vëzhgim", hypothesis: "Hipotezë", lesson: "Mësim", proposed_change: "Ndryshim i propozuar",
};
const LABEL_TEXT: Record<ExperienceFact["label"], string> = {
  worked: "Pas këtij veprimi situata u përmirësua shumicën e herëve. Kjo është lidhje në kohë, jo provë se e shkaktoi veprimi.",
  did_not_help: "Shumicën e herëve, pas këtij veprimi situata nuk ndryshoi.",
  failed: "Shpesh nuk u krye, ose nuk dihet nëse u krye.",
  mixed: "Rezultatet e matura janë të përziera.",
  uncertain: "Ende është matur shumë pak për të thënë nëse ndihmon.",
  observed: "",
};
const COUNT_TEXT: Record<string, string> = {
  proposed: "propozuar", approved: "miratuar", executing: "në kryerje", executed: "kryer", failed: "dështuar", uncertain: "pa u ditur nëse u krye",
  rejected: "refuzuar", expired: "skaduar", improved: "u përmirësua", no_change: "pa ndryshim", pending: "në pritje të matjes", inconclusive: "pa përfundim",
  execution_uncertain: "kryerja e pasigurt", not_measurable: "e pamatshme", followed: "u ndoq", useful: "i dobishëm", not_useful: "jo i dobishëm",
  incorrect: "i pasaktë", acknowledged: "parë", dismissed: "hequr", snoozed: "shtyrë", resolved: "zgjidhur", recurring: "të përsëritura",
  customers: "klientë", level_pattern: "të përsëritura te disa klientë", level_association: "lidhje mes dy gjërave", level_hypothesis: "hipoteza",
  waiting: "presin përgjigje", ready: "gati", resuming: "po përgatiten", resumed: "u përgatitën", concluded: "pa veprim", superseded: "vetëm për klientët",
  cancelled: "mbyllur pa përgjigje",
};
const ORIGIN_TEXT: Record<string, string> = { finding: "Nga zbulimet", reading: "Nga leximi i rasteve", continuation: "Pas përgjigjes sate", learning: "Nga mësimet" };

function subjectText(fact: ExperienceFact, operations: Record<string, string>) {
  const [kind, ...rest] = fact.subject.split(":");
  const value = rest.join(":");
  if (kind === "operation") return operations[value] ?? value;
  if (kind === "origin") return ORIGIN_TEXT[value] ?? value;
  if (fact.subject === "feedback:readings") return "Vlerësimet e tua për leximet";
  if (kind === "feedback") return "Vendimet e tua për njoftimet";
  if (kind === "findings") return "Zbulimet nga bisedat";
  if (kind === "continuations") return "Pyetjet për veprimet";
  return fact.subject;
}
const countsText = (counts: Record<string, number>) => Object.entries(counts)
  .filter(([key, n]) => n > 0 && COUNT_TEXT[key]).map(([key, n]) => `${n} ${COUNT_TEXT[key]}`).join(" · ");

function itemText(item: ConsolidationItem) {
  if (item.kind === "duplicate") {
    if (item.target === "question") return `${item.refs.length} pyetje të hapura për pronarin kanë të njëjtin tekst; mjafton t’i përgjigjesh së parës.`;
    if (item.target === "lesson") return `${item.refs.length} mësime të Agjentit kanë të njëjtin tekst.`;
    return `${item.refs.length} njohuri aktive kanë të njëjtin tekst${item.ranks[0] === "owner" ? "; mbahet ajo e shkruar nga ti" : ""}.`;
  }
  if (item.kind === "outdated") return `Një njohuri e marrë nga ${item.sourceKind === "instagram" ? "Instagrami" : "faqja"} nuk shfaqet më atje që nga ${albanianDate(item.since)}.`;
  const total = Object.values(item.findings).reduce((sum, n) => sum + n, 0);
  return `Rishikimi i njohurive gjeti ${total} ${total === 1 ? "pikë" : "pika"} ku njohuritë kundërshtojnë ose përsërisin njëra-tjetrën.`;
}

export function LearningPanel({ slug }: { slug: string }) {
  const [view, setView] = useState<LearningView | "loading" | "failed">("loading");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const refresh = (): Promise<LearningView | "failed"> => fetch(`/api/business-assistant/attention/learning?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
    .then(async (r): Promise<LearningView | "failed"> => r.ok ? await r.json() as LearningView : "failed", (): "failed" => "failed");
  useEffect(() => { let live = true; refresh().then(v => { if (live) setView(v); }); return () => { live = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  if (view === "loading" || view === "failed" || !view.enabled) return null;
  const decide = async (id: string, op: "accept" | "dismiss") => {
    setBusy(id); setNote(null);
    try {
      const response = await fetch("/api/business-assistant/attention/learning", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, op, id }) });
      const result = await response.json().catch(() => null) as (NoteDecision & { error?: string }) | null;
      if (!response.ok || !result) setNote(result?.error ?? "Veprimi nuk u krye.");
      else if (result.status === "unchanged") setNote("Ky ndryshim nuk do të ndryshonte asgjë nga ajo që është ruajtur.");
      else if (result.status === "failed") setNote("Ndryshimi nuk u përgatit. Mund të mos jetë më i mundur nga këtu.");
      setView(await refresh());
    } finally { setBusy(null); }
  };
  const base = `/b/${encodeURIComponent(slug)}`;
  const open = view.notes.filter(n => n.state === "open");
  const decided = view.notes.filter(n => n.state !== "open");
  const run = view.lastRun;
  return <section className="assistant-attention learning-panel" aria-labelledby="learning-title">
    <header>
      <h2 id="learning-title"><Icon name="history" size={18} />Mësimet nga përvoja{open.length > 0 && <span>{open.length}</span>}</h2>
      {run?.finishedAt && <small>Reflektimi i fundit: {albanianDate(run.finishedAt)}</small>}
    </header>
    {!run && <p>Reflektimi i parë javor nuk është bërë ende. Më poshtë është ajo që tregon historia deri tani.</p>}
    {run?.status === "failed" && <p role="status">Reflektimi i fundit nuk u përfundua; provohet përsëri javën tjetër.</p>}
    {run?.status === "skipped" && <p>Reflektimi i kësaj jave nuk u bë: nuk kishte asgjë të re për të parë.</p>}

    {open.length > 0 && <ul className="learning-notes">
      {open.map(n => <li key={n.id} data-kind={n.kind}>
        <span className="learning-kind">{KIND_TEXT[n.kind]}</span>
        <p>{n.statement}</p>
        {n.uncertainty && <small>E pasigurt: {n.uncertainty}</small>}
        {n.change && <small>Veprimi: {view.operations[n.change.operation] ?? n.change.operation}. Përgatitet si propozim dhe kryhet vetëm kur e miraton.</small>}
        <div className="proposed-action-buttons">
          {n.kind === "proposed_change" && view.proposals && <button type="button" className="btn btn-primary btn-small" disabled={busy !== null} onClick={() => decide(n.id, "accept")}>
            <Icon name="spark" size={13} />{busy === n.id ? "Po përgatitet…" : "Përgatite si veprim"}</button>}
          <button type="button" className="btn btn-ghost btn-small" disabled={busy !== null} onClick={() => decide(n.id, "dismiss")}>Hiqe</button>
        </div>
      </li>)}
    </ul>}
    {note && <small role="status">{note}</small>}
    {decided.filter(n => n.state === "accepted").map(n => <div key={n.id} className="learning-accepted">
      <span className="learning-kind">{KIND_TEXT[n.kind]}</span>
      <p>{n.statement}</p>
      <ProposedAction slug={slug} source={{ kind: "learning", id: n.id }} />
    </div>)}

    <details className="learning-section">
      <summary>Çfarë tregon historia ({view.experience.facts.length})</summary>
      {view.experience.facts.length === 0 ? <p>Ende nuk ka histori veprimesh ose vlerësimesh.</p> : <dl className="learning-facts">
        {view.experience.facts.map(fact => <div key={fact.ref}>
          <dt>{subjectText(fact, view.operations)}</dt>
          <dd>{[LABEL_TEXT[fact.label], countsText(fact.counts)].filter(Boolean).join(" ")}</dd>
        </div>)}
      </dl>}
    </details>
    <details className="learning-section">
      <summary>Kontrolli i kujtesës ({view.consolidation.items.length})</summary>
      <p>{view.consolidation.counts.entries} njohuri aktive: {view.consolidation.counts.owner} nga ti, {view.consolidation.counts.instructions} nga udhëzimet,
        {" "}{view.consolidation.counts.imported} nga faqja ose Instagrami, {view.consolidation.counts.unknown} pa burim të shënuar.</p>
      {view.consolidation.items.length === 0 ? <p>Nuk u gjet asnjë dublikatë e saktë ose njohuri që burimi nuk e tregon më.</p> : <ul className="learning-items">
        {view.consolidation.items.map((item, i) => <li key={i}>{itemText(item)}</li>)}
      </ul>}
      <Link href={`${base}/knowledge`} className="btn btn-ghost btn-small">Hap njohuritë</Link>
    </details>
  </section>;
}
