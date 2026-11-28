"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { applyReorganizeAction, reviewKnowledgeAction } from "@/lib/knowledge/proposal-actions";
import type { ReorganizeItem, ReorganizeReview } from "@/lib/knowledge/reorganize-review";

const sectionNames = { contacts: "kontaktet", location: "adresën", hours: "orarin" } as const;
const statusNames = { active: "Përdoret", off: "E fikur", pending: "Në pritje" } as const;
const heads: Record<ReorganizeItem["kind"], { icon: string; label: string }> = {
  merge: { icon: "copy", label: "Bashkohen" }, profile: { icon: "store", label: "I takon profilit" },
  conflict: { icon: "info", label: "Kërkon vendimin tënd" }, instructions: { icon: "agents", label: "Fakte te udhëzimet" },
};

/**
 * Mëso Agjentin → Rishiko dhe riorganizo: what would be merged or moved, where it would be kept, and what needs the
 * owner's decision (both versions with their sources). The chosen items are applied together as one version.
 */
export function ReorganizeReviewPanel({ slug }: { slug: string }) {
  const router = useRouter();
  const base = `/b/${encodeURIComponent(slug)}`;
  const [review, setReview] = useState<ReorganizeReview | null>(null);
  const [busy, setBusy] = useState<"review" | "apply" | null>(null);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [keepIn, setKeepIn] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<Record<string, { title: string; body: string }>>({});
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function run() {
    setBusy("review"); setMessage(null);
    const result = await reviewKnowledgeAction(slug).catch(() => ({ error: "Rishikimi nuk u krye. Provo përsëri." }));
    setBusy(null);
    if ("error" in result) { setMessage({ text: result.error ?? "", error: true }); return; }
    setReview(result.review);
    setChosen({});
    setKeepIn({}); setEdits({});
  }

  const actionable = (item: ReorganizeItem) => item.kind === "merge" || (item.kind === "profile" && item.stated) || (item.kind === "conflict" && Boolean(keepIn[item.key]) && item.entries.length > 1 && !item.instructions && !item.lesson);
  // A conflict between entries is settled here (one stays or is put back in use, the others are switched off);
  // a conflict with the instructions or a lesson is corrected where they are kept.
  const choosable = (item: ReorganizeItem) => item.kind === "conflict" && item.entries.length > 1 && !item.instructions && !item.lesson;
  const selected = (review?.items ?? []).filter(item => chosen[item.key] && actionable(item));

  async function apply() {
    const choices = selected.map(item => {
      if (item.kind === "merge") {
        const keep = item.entries.find(entry => entry.id === item.keep)!;
        const text = edits[item.key] ?? { title: item.title, body: item.body };
        return { kind: "merge", keep: { id: keep.id, expected: keep.updatedAt }, ...text, off: item.entries.filter(entry => entry.id !== keep.id).map(entry => ({ id: entry.id, expected: entry.updatedAt })) };
      }
      const entries = item.kind === "conflict" ? item.entries.filter(entry => entry.id !== keepIn[item.key] && entry.status === "active") : item.kind === "profile" ? item.entries : [];
      const kept = item.kind === "conflict" ? item.entries.find(entry => entry.id === keepIn[item.key] && entry.status === "off") : undefined;
      return { kind: "off", off: entries.map(entry => ({ id: entry.id, expected: entry.updatedAt })), ...(kept ? { on: { id: kept.id, expected: kept.updatedAt } } : {}) };
    }).filter(choice => choice.kind === "merge" || choice.off.length || "on" in choice);
    if (!choices.length) { setMessage({ text: "Zgjedhjet nuk ndryshojnë asgjë.", error: true }); return; }
    setBusy("apply"); setMessage(null);
    const result = await applyReorganizeAction(slug, choices, crypto.randomUUID()).catch(() => ({ error: "Ndryshimet nuk u zbatuan." }));
    setBusy(null);
    if ("error" in result && result.error) { setMessage({ text: result.error, error: true }); if ("stale" in result && result.stale) setReview(null); return; }
    setMessage({ text: "success" in result ? result.success ?? "" : "" });
    setReview(null);
    router.refresh();
  }

  return <section id="riorganizo" className="panel section-pad learn-reorganize" aria-labelledby="learn-reorganize-title">
    <header className="learn-source-head">
      <span className="profile-group-icon" aria-hidden="true"><Icon name="refresh" size={20} /></span>
      <div>
        <h2 id="learn-reorganize-title">Rishiko dhe riorganizo</h2>
        <p className="muted-copy">Lexon bashkë njohuritë, propozimet, udhëzimet, mësimet dhe profilin e biznesit. Tregon çfarë bashkohet, çfarë i takon profilit dhe ku dy burime nuk përputhen. Asgjë nuk ndryshon pa zgjedhjen tënde; asgjë nuk fshihet.</p>
      </div>
    </header>
    {!review && <button type="button" className="btn btn-ghost justify-self-start" disabled={busy !== null} onClick={() => void run()}>{busy === "review" ? "Po rishikohet…" : "Rishiko tani"}</button>}
    {review && !review.items.length && <p className="muted-copy" role="status"><Icon name="check" size={14} /> Kontrolli nuk gjeti ndryshime për të propozuar në materialin e lexuar.</p>}
    {review && <p className="muted-copy" role="status">
      Kontrolluar: {review.coverage.knowledge} nga {review.coverage.knowledgeTotal} njohuri dhe {review.coverage.lessons} nga {review.coverage.lessonsTotal} mësime aktive.
      {review.coverage.instructions ? " Udhëzimet u përfshinë." : " Nuk ka udhëzime të shkruara."}
      {review.coverage.textLimited && " Disa tekste u lexuan pjesërisht."}
    </p>}
    {review && review.items.length > 0 && <ul className="learn-reorganize-list">
      {review.items.map(item => {
        const head = heads[item.kind];
        const canApply = actionable(item);
        return <li key={item.key} className={`is-${item.kind}`}>
          <div className="learn-reorganize-head">
            {item.kind !== "instructions" && !(item.kind === "profile" && !item.stated) && item.kind !== "conflict" &&
              <input type="checkbox" aria-label="Zbato këtë" checked={Boolean(chosen[item.key])} onChange={event => setChosen({ ...chosen, [item.key]: event.target.checked })} />}
            <span className="learn-reorganize-kind"><Icon name={head.icon} size={14} /> {head.label}</span>
          </div>
          {item.explanation && <p className="learn-reorganize-why">{item.explanation}</p>}
          {"entries" in item && item.entries.length > 0 && <ul className="learn-reorganize-entries">
            {item.entries.map(entry => <li key={entry.id}>
              {choosable(item) && entry.status !== "pending" && <input type="radio" name={item.key} aria-label={`Përdor “${entry.title}”`} checked={keepIn[item.key] === entry.id}
                onChange={() => { setKeepIn({ ...keepIn, [item.key]: entry.id }); setChosen({ ...chosen, [item.key]: true }); }} />}
              <div>
                <b>{entry.title}</b> <span className={`status-badge ${entry.status === "active" ? "status-connected" : "status-paused"}`}>{statusNames[entry.status]}</span>
                <blockquote className="learn-quote">{entry.evidence}</blockquote>
                <details><summary>Shiko gjithë njohurinë</summary><p className="learn-text">{entry.body}</p></details>
                <Link className="inline-link" href={`${base}/knowledge?entry=${entry.id}`}>Hap njohurinë</Link>
              </div>
            </li>)}
          </ul>}
          {item.kind === "conflict" && item.instructions && <blockquote className="learn-quote"><small>Udhëzimet e Agjentit</small>{item.instructions}</blockquote>}
          {item.kind === "conflict" && item.lesson && <blockquote className="learn-quote"><small>Një mësim i Agjentit</small>{item.lesson}</blockquote>}
          {item.kind === "merge" && <div className="learn-reorganize-result">
            <small>Ruhet te “{item.entries.find(entry => entry.id === item.keep)?.title}”; të tjerat fiken (mbeten në listë si të fikura):</small>
            <input className="field" value={(edits[item.key] ?? item).title} maxLength={500} onChange={event => setEdits({ ...edits, [item.key]: { ...(edits[item.key] ?? { title: item.title, body: item.body }), title: event.target.value } })} aria-label="Titulli i bashkuar" />
            <textarea className="field" rows={5} value={(edits[item.key] ?? item).body} maxLength={8000} onChange={event => setEdits({ ...edits, [item.key]: { ...(edits[item.key] ?? { title: item.title, body: item.body }), body: event.target.value } })} aria-label="Teksti i bashkuar" />
          </div>}
          {item.kind === "profile" && (item.stated
            ? <p className="muted-copy">Kontrollo {sectionNames[item.section]} te <Link className="inline-link" href={`${base}/agents/business#profile-${item.section}`}>Biznesi</Link>. Kur e zgjedh, çaktivizohet e gjithë njohuria.</p>
            : <p className="muted-copy">Profili nuk e thotë ende {sectionNames[item.section]}. <Link className="inline-link" href={`${base}/agents/business#profile-${item.section}`}>Plotësoje te Biznesi</Link>, pastaj rishiko.</p>)}
          {item.kind === "conflict" && choosable(item) && <p className="muted-copy">Zgjidh cilën përdor Agjenti; tjetra fiket dhe mbetet në listë si e fikur.</p>}
          {item.kind === "conflict" && (item.instructions || item.lesson) && <p className="muted-copy">Korrigjoje aty ku mbahet:{" "}
            {item.instructions && <Link className="inline-link" href={`${base}/agents`}>Udhëzimet</Link>}{item.lesson && <> <Link className="inline-link" href={`${base}/agents/memory`}>Mësimet</Link></>}</p>}
          {item.kind === "instructions" && <>
            <blockquote className="learn-quote"><small>Udhëzimet e Agjentit</small>{item.instructions}</blockquote>
            <Link className="btn btn-ghost justify-self-start" href={`${base}/agents`}>Ndaj faktet nga udhëzimet</Link>
          </>}
          {!canApply && chosen[item.key] && item.kind === "conflict" && <small className="muted-copy">Zgjidh njërën për ta zbatuar.</small>}
        </li>;
      })}
    </ul>}
    {review && review.items.length > 0 && <footer className="learn-actions">
      <button type="button" className="btn btn-primary" disabled={busy !== null || !selected.length} onClick={() => void apply()}>{busy === "apply" ? "Po zbatohet…" : `Zbato ${selected.length || ""}`.trim()}</button>
      <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void run()}>Rishiko përsëri</button>
      <small className="muted-copy">Zbatohen bashkë si një version; Rikthe i kthen të gjitha.</small>
    </footer>}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "learn-error" : "knowledge-source-message"}>{message.text}</p>}
  </section>;
}
