"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { compareSourceProposal, testSourceProposal } from "@/lib/knowledge/proposal-actions";
import type { CurrentMatch, PendingProposal } from "@/lib/knowledge/proposal-compare";

type Reply = { reply: string; knowledge: string[] };
type Test = { message: string; current: Reply; proposed: Reply };

const sourceName = (source: PendingProposal["source"]) => source?.kind === "instagram" ? "Instagram" : source?.kind === "website" ? "Faqja e webit" : "Burimi";
const isLink = (value?: string | null): value is string => typeof value === "string" && /^https?:\/\//i.test(value);
const shortLink = (value: string) => value.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/**
 * One proposal from a source, reviewed end to end: what the source says (with its link and quote), the active knowledge
 * on the same topic and where they disagree, the same customer question answered now and with the proposal, then
 * Publiko (the proposal on, the chosen entries off, as one versioned change) or Refuzo.
 */
export function ProposalReview({ slug, proposal, open: initiallyOpen, sourceUrl }: { slug: string; proposal: PendingProposal; open: boolean; sourceUrl?: string | null }) {
  // The page the proposal was read from: its own link when it kept one, else the business's website for website proposals.
  const link = isLink(proposal.source?.ref) ? proposal.source.ref : proposal.source?.kind === "website" && isLink(sourceUrl) ? sourceUrl : null;
  const quote = proposal.source?.evidence?.trim();
  const router = useRouter();
  const [open, setOpen] = useState(initiallyOpen);
  const [draft, setDraft] = useState({ title: proposal.title, body: proposal.body });
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState<CurrentMatch[] | null>(null);
  const [replace, setReplace] = useState<Set<string>>(new Set());
  const [comparedDraft, setComparedDraft] = useState<typeof draft | null>(null);
  const [comparing, setComparing] = useState(false);
  const [question, setQuestion] = useState("");
  const [test, setTest] = useState<Test | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<"accept" | "reject" | null>(null);
  const edited = draft.title !== proposal.title || draft.body !== proposal.body;
  const comparisonReady = current !== null && comparedDraft?.title === draft.title && comparedDraft.body === draft.body;
  const unresolved = comparisonReady && current.some(match => match.differs && !replace.has(match.id));

  async function compare() {
    setComparing(true); setError("");
    const result = await compareSourceProposal(slug, proposal.id, edited ? draft : undefined).catch(() => ({ error: "Krahasimi nuk u krye. Provo përsëri." }));
    setComparing(false);
    if ("error" in result) { setError(result.error ?? ""); return; }
    setCurrent(result.comparison.current);
    setComparedDraft(draft);
    setReplace(new Set());
    setQuestion(value => value || result.comparison.question);
  }
  useEffect(() => { if (open && current === null && !comparing && !error && !edited) void compare(); });
  // A test belongs to the text and the choices it ran with.
  useEffect(() => { setTest(null); }, [draft.title, draft.body, replace, question]);

  async function runTest() {
    setTesting(true); setError("");
    const result = await testSourceProposal(slug, proposal.id, [...replace], question, edited ? draft : undefined).catch(() => ({ error: "Prova nuk u krye. Provo përsëri." }));
    setTesting(false);
    if ("error" in result) setError(result.error ?? ""); else setTest(result.test);
  }

  async function decide(decision: "accept" | "reject") {
    if (decision === "accept" && (!comparisonReady || unresolved)) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/business-sources?slug=${encodeURIComponent(slug)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decide", id: proposal.id, decision, expected: proposal.updatedAt, requestId: crypto.randomUUID(),
          ...(decision === "accept" && edited ? { edit: draft } : {}),
          ...(decision === "accept" ? { switchOff: (current ?? []).filter(match => replace.has(match.id)).map(match => ({ id: match.id, expected: match.updatedAt })) } : {}) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(response.status === 409
        ? `${result.error || "Të dhënat ndryshuan ndërkohë."} Rishqyrtoje me gjendjen e re.` : result.error || "Vendimi nuk u ruajt. Asgjë nuk ndryshoi.");
      setDone(decision);
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Vendimi nuk u ruajt."); }
    finally { setBusy(false); }
  }

  if (done) return <li className="learn-proposal is-done">
    <p role="status"><Icon name="check" size={16} /> {done === "accept"
      ? <>“{draft.title}” u publikua{replace.size ? ` dhe ${replace.size === 1 ? "njohuria e vjetër u fik" : `${replace.size} njohuri të vjetra u fikën`}` : ""}. Agjenti e përdor në përgjigjet e reja. Mund ta kthesh te Historiku i ndryshimeve.</>
      : <>Propozimi “{proposal.title}” u refuzua. Agjenti vazhdon si më parë.</>}</p>
    {done === "accept" && <Link className="btn btn-ghost" href={`/b/${slug}/agents/test`}>Provo Agjentin</Link>}
  </li>;

  return <li className={`learn-proposal ${open ? "is-open" : ""}`}>
    <button type="button" className="learn-proposal-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="profile-group-icon" aria-hidden="true"><Icon name={proposal.source?.kind === "instagram" ? "instagram" : "globe"} size={18} /></span>
      <span><b>{proposal.title}</b><small>{sourceName(proposal.source)}{link ? ` · ${shortLink(link)}` : ""}</small></span>
      <span aria-hidden="true">{open ? "▴" : "▾"}</span>
    </button>
    {open && <div className="learn-proposal-body">
      <ol className="learn-steps" aria-label="Hapat e shqyrtimit">
        <li className="is-done">Propozimi</li>
        <li className={current ? "is-done" : ""}>Krahasimi</li>
        <li className={test ? "is-done" : ""}>Prova</li>
        <li>Publikimi</li>
      </ol>

      <section className="learn-block" aria-label="Propozimi">
        <h3>Çfarë thotë burimi</h3>
        {editing ? <div className="grid gap-2">
          <label className="form-label">Titulli<input className="field" disabled={comparing || testing || busy} value={draft.title} maxLength={500} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
          <label className="form-label">Teksti që do të lexojë Agjenti<textarea className="field" rows={6} disabled={comparing || testing || busy} value={draft.body} maxLength={8000} onChange={event => setDraft({ ...draft, body: event.target.value })} /></label>
          <button type="button" className="btn btn-ghost justify-self-start" onClick={() => setEditing(false)}>Mbyll redaktimin</button>
        </div> : <>
          <p className="learn-text">{draft.body}</p>
          <button type="button" className="learn-edit" onClick={() => setEditing(true)}><Icon name="edit" size={14} /> Ndrysho tekstin para publikimit</button>
        </>}
        {quote && quote !== proposal.body.trim() ? <blockquote className="learn-quote">
          <small>Citim nga {link ? <a href={link} target="_blank" rel="noreferrer">{shortLink(link)}</a> : sourceName(proposal.source).toLowerCase()}</small>
          {quote}
        </blockquote> : link && <small className="muted-copy">Fjalë për fjalë nga <a className="inline-link" href={link} target="_blank" rel="noreferrer">{shortLink(link)}</a></small>}
      </section>

      <section className="learn-block" aria-label="Krahasimi" aria-busy={comparing}>
        <h3>Çfarë përdor Agjenti tani për këtë temë</h3>
        {comparing && <p className="muted-copy" role="status"><span className="discovery-spinner" aria-hidden="true" /> Po krahasohet me njohuritë aktuale…</p>}
        {!comparing && (!comparisonReady || error) && <button type="button" className="btn btn-ghost justify-self-start"
          disabled={busy || testing || draft.title.trim().length < 2 || draft.body.trim().length < 2} onClick={() => void compare()}>Krahaso tekstin aktual</button>}
        {comparisonReady && !current.length && <p className="muted-copy">Krahasimi nuk gjeti njohuri të ngjashme në materialin e kontrolluar.</p>}
        {comparisonReady && current.length > 0 && <ul className="learn-matches">
          {current.map(match => <li key={match.id} className={match.differs ? "differs" : ""}>
            <div>
              <b>{match.title}</b>
              {match.differs ? <p className="learn-difference"><Icon name="info" size={14} /> {match.difference || "Thotë diçka ndryshe nga propozimi."}</p> : <p className="muted-copy">Thotë të njëjtën gjë.</p>}
              <blockquote className="learn-quote">{match.evidence}</blockquote>
              <details><summary>Shiko gjithë njohurinë</summary><p className="learn-text">{match.body}</p></details>
              <Link className="inline-link" href={`/b/${slug}/knowledge?entry=${match.id}`}>Hap njohurinë</Link>
            </div>
            <label className="toggle-label">
              <span>Zëvendëso gjithë njohurinë<small>{replace.has(match.id) ? "Kjo hyrje çaktivizohet e plotë. Kontrollo që propozimi përmban detajet që do të mbash." : "Kjo hyrje mbetet në përdorim."}</small></span>
              <input type="checkbox" className="switch-input" disabled={comparing || testing || busy} checked={replace.has(match.id)} onChange={() => setReplace(set => { const next = new Set(set); if (next.has(match.id)) next.delete(match.id); else next.add(match.id); return next; })} />
            </label>
          </li>)}
        </ul>}
        {unresolved && <p className="learn-warning" role="status">Zgjidh cilën njohuri të zëvendësosh ose ndrysho propozimin që të përputhet me informacionin aktual.</p>}
      </section>

      <section className="learn-block" aria-label="Prova">
        <h3>Provo para publikimit</h3>
        <p className="muted-copy">E njëjta pyetje merr dy përgjigje: si sot dhe me propozimin. Asgjë nuk ruhet dhe asnjë klient nuk merr mesazh.</p>
        <form className="learn-test-form" onSubmit={event => { event.preventDefault(); void runTest(); }}>
          <input className="field" disabled={testing || busy} value={question} maxLength={1000} placeholder="Shkruaj një pyetje si klient…" onChange={event => setQuestion(event.target.value)} aria-label="Pyetja e klientit" />
          <button className="btn btn-ghost" type="submit" disabled={testing || comparing || busy || !question.trim() || !comparisonReady}>{testing ? "Po provohet…" : "Provo"}</button>
        </form>
        {test && <div className="learn-compare">
          <article><small>Tani</small><p>{test.current.reply}</p>{test.current.knowledge.length > 0 && <small className="muted-copy">Lexoi: {test.current.knowledge.join(" · ")}</small>}</article>
          <article className="is-proposed"><small>Me propozimin</small><p>{test.proposed.reply}</p>{test.proposed.knowledge.length > 0 && <small className="muted-copy">Lexoi: {test.proposed.knowledge.join(" · ")}</small>}</article>
        </div>}
      </section>

      <footer className="learn-actions">
        <button type="button" className="btn btn-primary" disabled={busy || comparing || testing || !comparisonReady || unresolved} onClick={() => void decide("accept")}>Publiko</button>
        <button type="button" className="btn btn-ghost" disabled={busy || comparing || testing} onClick={() => void decide("reject")}>Refuzo</button>
        <small className="muted-copy">{!comparisonReady ? "Publikimi hapet pas krahasimit." : unresolved ? "Zgjidh si ta zgjidhësh mospërputhjen përpara publikimit." : test ? "Publikimi ruhet si version; Rikthe e kthen siç ishte." : "Mund ta publikosh pa provë, por prova tregon ndryshimin."}</small>
      </footer>
      {error && <p className="learn-error" role="alert">{error}</p>}
    </div>}
  </li>;
}

/** The proposals as the page opened them: a decided one stays with its result while the counts refresh around it. */
export function ProposalList({ slug, proposals, focus, sourceUrl }: { slug: string; proposals: PendingProposal[]; focus?: string; sourceUrl?: string | null }) {
  const [shown] = useState(proposals);
  return <ul className="learn-proposals">
    {shown.map((proposal, index) => <ProposalReview key={`${proposal.id}:${proposal.updatedAt}`} slug={slug} proposal={proposal} open={focus ? focus === proposal.id : index === 0} sourceUrl={sourceUrl} />)}
  </ul>;
}
