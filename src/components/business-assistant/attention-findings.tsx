"use client";
import { useEffect, useState } from "react";
import { ProposedAction } from "./proposed-action";
import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import { ParticipantAvatar } from "@/components/dashboard/participant-avatar";
import type { FindingsView, ObservationStatus, OwnerFinding } from "@/lib/business-assistant/attention-findings-service";
import type { Aspect, Level, Relation } from "@/lib/business-assistant/attention-findings";
import { sourceHref } from "./attention-analysis";
import "./attention.css";

/**
 * "Zbulimet" on Aktiviteti (Phase 3): what several customers said or experienced over recent weeks, read weekly by the
 * server where a platform admin switched it on. Each finding shows its level, the customers' own words with a link to
 * each conversation, how many customers it rests on out of those who wrote, what speaks against it, and how it stands
 * against the business's records. It proposes nothing to execute: the owner reads, opens the conversations or records
 * and decides. Hidden entirely while the business does not have it.
 */
export const levelLabels: Record<Level, string> = {
  pattern: "E përsëritur te disa klientë",
  association: "Dy gjëra që shfaqen bashkë (jo shkak)",
  hypothesis: "Hipotezë për t’u kontrolluar",
};
export const statusLabels: Record<ObservationStatus, string> = {
  observed: "U pa në leximin e fundit",
  not_observed: "Nuk u pa në leximin e fundit; kjo nuk do të thotë se u zgjidh",
  unobserved: "Leximi i fundit kishte pak biseda për ta parë",
};
/** By aspect: what the business knows, what it offers, what customers experience. Combinations the server never keeps are absent. */
export const relationLabels: Record<Aspect, Partial<Record<Relation, string>>> = {
  knowledge: {
    not_covered: "Sipas leximit, të dhënat e biznesit nuk i përgjigjen kësaj",
    covered: "Njohuritë e biznesit i përgjigjen tashmë",
    contradicted: "Të dhënat e biznesit thonë diçka tjetër",
  },
  offering: {
    not_covered: "Sipas të dhënave, ajo që kërkojnë klientët nuk ofrohet",
    covered: "Sipas të dhënave, ajo që kërkojnë klientët ofrohet",
  },
  experience: {
    covered: "Përvoja e klientëve përputhet me të dhënat e biznesit",
    contradicted: "Klientët përshkruajnë diçka ndryshe nga ç’kanë shënuar të dhënat e biznesit",
  },
};
const date = (value: string | null) => value ? new Date(value).toLocaleDateString("sq-AL", { day: "numeric", month: "short" }) : "";

/** The support line: who it rests on, out of whom, and what speaks against it; never a share. */
export function supportText(finding: Pick<OwnerFinding, "support" | "level" | "safety">) {
  const { customers, exact, of, contradicting } = finding.support;
  // Not exact: some quotes have no identified customer (customer-count.ts), so the count is a lower bound.
  const base = `${exact ? "" : "të paktën "}${customers === 1 ? "1 klient" : `${customers} klientë`}${of ? ` nga ${of} që shkruan` : ""}`;
  return [base, contradicting ? `${contradicting} ${contradicting === 1 ? "mesazh" : "mesazhe"} kundër` : null].filter(Boolean).join(" · ");
}

type Choice = { state: "useful" } | { state: "dismissed"; reason: "incorrect" | "not_important" };

export function AttentionFindings({ slug }: { slug: string }) {
  const [view, setView] = useState<FindingsView | "loading" | "failed">("loading");
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/business-assistant/attention/findings?slug=${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(response => response.ok ? response.json() as Promise<FindingsView> : Promise.reject())
      .then(result => { if (alive) setView(result); }, () => { if (alive) setView("failed"); });
    return () => { alive = false; };
  }, [slug]);
  // Off, not yet read or not readable: nothing to show (the follow-ups above are unaffected).
  if (view === "loading" || view === "failed" || !view.enabled) return null;

  async function choose(finding: OwnerFinding, choice: Choice) {
    if (view === "loading" || view === "failed" || !view.enabled) return;
    setSaving(finding.id); setError(null);
    try {
      const response = await fetch("/api/business-assistant/attention/findings", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, findingId: finding.id, ...choice }) });
      if (!response.ok) throw Error();
      setView({ ...view, findings: choice.state === "dismissed" ? view.findings.filter(f => f.id !== finding.id)
        : view.findings.map(f => f.id === finding.id ? { ...f, feedback: "useful" } : f) });
    } catch { setError("Zgjedhja nuk u ruajt. Provo përsëri."); }
    finally { setSaving(null); }
  }
  return <FindingsList slug={slug} view={view} saving={saving} error={error} onChoose={choose} />;
}

/** The findings as shown, from the server's view; `onChoose` records a member's judgement. */
export function FindingsList({ slug, view, saving, error, onChoose }: { slug: string; view: Extract<FindingsView, { enabled: true }>;
  saving: string | null; error: string | null; onChoose: (finding: OwnerFinding, choice: Choice) => void }) {
  const base = `/b/${encodeURIComponent(slug)}`;
  const choose = onChoose;
  const run = view.latestRun;
  return <section className="assistant-attention attention-findings" aria-labelledby="attention-findings-title">
    <header>
      <h2 id="attention-findings-title"><Icon name="spark" size={18} />Zbulimet nga bisedat{view.findings.length > 0 && <span>{view.findings.length}</span>}</h2>
      {run?.window.from && <small>{date(run.window.from)} – {date(run.window.to)}</small>}
    </header>
    {!run && <p>Leximi i parë javor nuk është bërë ende.</p>}
    {run?.status === "unobserved" && <p>Në javët e fundit shkruan pak klientë për të parë diçka të përsëritur. Kjo nuk do të thotë se nuk ka asgjë.</p>}
    {run?.status === "failed" && <p role="status">Leximi i fundit nuk u përfundua; provohet përsëri automatikisht.</p>}
    {run && run.status !== "unobserved" && view.findings.length === 0 && run.status !== "failed" && <p>Nuk doli asgjë që e thonë disa klientë në leximin e fundit.</p>}
    {run?.knowledgeNote && <p className="attention-findings-note">
      <Icon name="info" size={13} />Disa klientë pyetën për gjëra që biznesi nuk i ka shënuar ende te Agjenti. Plotësimi i informacionit të biznesit
      (njohuri, produkte, shërbime) e ndihmon Agjentin të përgjigjet dhe leximin të dallojë çfarë mungon vërtet.
    </p>}
    {view.findings.length > 0 && <ul className="attention-findings-list">
      {view.findings.map(finding => <li key={finding.id}>
        <details className="attention-finding" data-safety={finding.safety || undefined}>
          <summary>
            <span className="attention-finding-level">{finding.safety && <Icon name="info" size={13} />}{levelLabels[finding.level]}</span>
            <strong>{finding.statement}</strong>
            <small>{supportText(finding)} · {statusLabels[finding.status]}</small>
          </summary>
          <div className="attention-finding-body">
            {finding.hypothesis && <dl className="attention-facts">
              {finding.hypothesis.because && <><dt>Shpjegim i mundshëm</dt><dd>{finding.hypothesis.because}</dd></>}
              <dt>Do ta hidhte poshtë</dt><dd>{finding.hypothesis.wouldContradict}</dd>
              <dt>Si ta kontrollosh</dt><dd>{finding.hypothesis.test}</dd>
            </dl>}
            <div className="attention-analysis-evidence">
              <span>Çfarë thanë klientët</span>
              {finding.evidence.map((quote, index) => {
                const name = quote.who?.name ?? "Klient";
                return <figure key={index} className="finding-quote">
                  <ParticipantAvatar name={name} src={quote.who?.avatarUrl} size={32} className="finding-quote-avatar" />
                  <div className="finding-quote-text">
                    <figcaption><strong>{name}</strong>{quote.who?.username && quote.who.username !== name && <span>@{quote.who.username}</span>}<span>{date(quote.at)}</span></figcaption>
                    <blockquote>{quote.quote}</blockquote>
                  </div>
                  <Link className="finding-quote-open" href={`${base}/inbox/${encodeURIComponent(quote.conversationId)}`}
                    aria-label={`Hap bisedën me ${name}`} title="Hap bisedën"><Icon name="chat" size={16} /></Link>
                </figure>;
              })}
            </div>
            {finding.records && <div className="attention-analysis-field">
              <span>{relationLabels[finding.records.aspect][finding.records.relation]}</span>
              {finding.records.changed && <span className="attention-analysis-outdated"><Icon name="refresh" size={13} />Këto të dhëna janë ndryshuar pas leximit</span>}
              {finding.records.sources.length > 0 && <ul className="attention-finding-sources">
                {finding.records.sources.map(source => {
                  const href = sourceHref(base, { ref: source.ref, kind: source.kind, title: source.title });
                  return <li key={source.ref}>{href ? <Link href={href}>{source.title || "Hape"}</Link> : source.title}</li>;
                })}
              </ul>}
            </div>}
            {finding.recommendation && <p className="attention-analysis-field"><span>Mund ta shqyrtosh</span>{finding.recommendation}</p>}
            {finding.recommendation && <ProposedAction slug={slug} source={{ kind: "finding", id: finding.id }} />}
            <small className="attention-finding-meta">
              {finding.support.timesObserved > 1 ? `Parë në ${finding.support.timesObserved} lexime javore · ${finding.support.allRunsExact ? "" : "të paktën "}${finding.support.allRuns} klientë gjithsej` : `Parë për herë të parë më ${date(finding.firstSeenAt)}`}
              {finding.window.coverage !== null && finding.window.coverage < 1 && ` · u lexuan ${Math.round(finding.window.coverage * 100)}% e mesazheve të klientëve`}
              {` · mesazhi më i ri ${date(finding.newestSupportAt)}`}
            </small>
            {view.canRate && <div className="attention-feedback" role="group" aria-label="A të ndihmon ky zbulim?">
              {finding.feedback === "useful" ? <span><Icon name="check" size={13} /> E shënove të dobishme</span>
                : <button type="button" disabled={saving === finding.id} onClick={() => choose(finding, { state: "useful" })}>E dobishme</button>}
              <button type="button" disabled={saving === finding.id} onClick={() => choose(finding, { state: "dismissed", reason: "incorrect" })}>Nuk është e saktë</button>
              <button type="button" disabled={saving === finding.id} onClick={() => choose(finding, { state: "dismissed", reason: "not_important" })}>Nuk ka rëndësi</button>
            </div>}
          </div>
        </details>
      </li>)}
    </ul>}
    {error && <p role="alert">{error}</p>}
    <small>Vëzhgime nga bisedat e klientëve me citimet e tyre, jo fakte të verifikuara. Nuk ndryshojnë dhe nuk dërgojnë asgjë.</small>
  </section>;
}
