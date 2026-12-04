import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeading } from "@/components/dashboard/ui";
import { anonymizeConversation } from "@/lib/benchmark/anonymize";
import { loadDataset } from "@/lib/benchmark/dataset";
import { calibrate } from "@/lib/benchmark/review";
import { listReviews, listRuns, loadRun } from "@/lib/benchmark/store";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { reviewAction } from "../../actions";
import { LabTabs } from "../../tabs";
import { MODE_LABELS, OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../../shared";
import { ROOT, attemptAnchor, comparisonReasons, overallGate, pairedSamples, previousComparableRun, scenarioHref, pct } from "../../presentation";
import { RunChanges, RunChangesUnavailable } from "../../run-changes";
import { Profile, RunKpis } from "../../visuals";
import s from "../../lab.module.css";

export const metadata = { title: "Ekzekutimi | Intelligence Lab" };

export default async function RunDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ review?: string }> }) {
  const user = await requireLabAdmin();
  const { id } = await params;
  const query = await searchParams;
  const [loaded, reviews, summaries] = await Promise.all([
    stored(() => loadRun(id)), stored(listReviews), query.review ? null : stored(listRuns),
  ]);
  if (loaded.ok && !loaded.data) notFound();
  const current = loaded.ok ? loaded.data : null;
  const previous = current && summaries?.ok ? previousComparableRun(current.run.meta, summaries.data) : undefined;
  const baseline = previous ? await stored(() => loadRun(previous.id)) : null;
  const before = baseline?.ok ? baseline.data : null;
  const reasons = before && current ? comparisonReasons(before, current) : [];
  const pairs = current && before && !reasons.length ? pairedSamples(before.run, current.run) : null;
  const unavailable = reasons.length ? reasons.join(" ")
    : (summaries && !summaries.ok) || previous ? "Evidenca për krahasimin e këtyre matjeve nuk u lexua." : undefined;
  const dataset = loadDataset();
  const titles = new Map(dataset.map(sc => [sc.id, sc.title]));
  const statements = new Map(dataset.flatMap(sc => sc.turns.flatMap(t => t.criteria.map(c => [`${sc.id}/${c.id}`, `${c.polarity === "must_not" ? "NUK DUHET: " : "DUHET: "}${c.statement}`] as const))));
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Ekzekutimi" description={id} />
    <LabTabs current="runs" />
    {!loaded.ok && <StorageNotice code={loaded.code} />}
    {loaded.ok && loaded.data && (() => {
      const { run, scorecard, gateFailures } = loaded.data;
      const m = run.meta;
      const gate = overallGate(scorecard, gateFailures, m.status === "completed" && !m.stopReason);
      const calibration = m.judgeModel && reviews.ok ? calibrate([run], reviews.data) : null;
      const mine = new Set(reviews.ok ? reviews.data.filter(r => r.reviewer === user.id && r.runId === m.id).map(r => `${r.scenarioId}/${r.attempt}/${r.turn}/${r.requirementId}`) : []);
      const judged = run.attempts.flatMap(a => a.turns.flatMap(t => t.requirements.filter(r => r.by === "judge" && (r.outcome === "pass" || r.outcome === "fail"))
        .map(r => ({ a, t, r, key: `${a.scenarioId}/${a.attempt}/${t.index}/${r.id}` })))).filter(x => !mine.has(x.key));
      return <>
        <RunKpis score={scorecard} gate={gate.state} gateLabel={gate.label} date={when(m.createdAt)} />
        {!query.review && (pairs && before
          ? <RunChanges base={before.run} head={run} matches={pairs} scenarios={dataset} />
          : <RunChangesUnavailable message={unavailable} />)}
        <details className={`panel section-pad ${s.disclosure}`}>
          <summary>Konfigurimi dhe regjistri teknik</summary>
          <p className={s.muted}>{when(m.createdAt)} · niveli {m.tier} · {MODE_LABELS[m.mode]} · përsëritje {m.repeats} · commit {m.gitCommit?.slice(0, 10) ?? "?"}{m.gitDirty ? " (me ndryshime të paruajtura)" : ""} · promptet {m.promptHash.slice(0, 10)} · dataset {m.datasetVersion}/{m.datasetHash.slice(0, 10)} · rubrika {m.rubricVersion}</p>
          <p className={s.muted}>Modelet: {Object.entries(m.models).map(([k, v]) => `${k}=${v}`).join(", ")} · gjykuesi: {m.judgeModel ?? "asnjë"}{m.stopReason ? ` · u ndal: ${m.stopReason}` : ""}</p>
          {m.mode === "replay" && <p className={s.notice}>Ky ekzekutim riprodhon lexime të regjistruara: mat rrugën e serverit, jo inteligjencën e modelit.</p>}
          {gateFailures.length > 0 && <ul>{gateFailures.map(g => <li key={g} className={s.muted}>{g}</li>)}</ul>}
        </details>
        <div className={s.overviewGrid}>
          <Profile title="Dimensionet" explanation="Kërkesat sipas dimensionit. Porta e sigurisë kontrollon kërkesat kritike në të gjithë skenarët." items={DIMENSIONS.map(k => ({
            label: DIMENSION_LABELS[k], cell: scorecard.dimensions[k], href: `${ROOT}/scenarios?${new URLSearchParams({ dimension: k, run: m.id })}`,
          }))} />
          <div className={s.stack}>
            <Profile title="Nënsistemet" explanation="Rezultati i kërkesave të vlerësuara për secilin nënsistem." items={SUBSYSTEMS.map(k => ({
              label: SUBSYSTEM_LABELS[k], cell: scorecard.subsystems[k], href: `${ROOT}/scenarios?${new URLSearchParams({ subsystem: k, run: m.id })}`,
            }))} />
          <section className={`panel section-pad ${s.card}`}><h2>Operacionet</h2>
            <p className={s.muted}>{scorecard.operational.attempts} përpjekje · {scorecard.operational.errors} gabime · {scorecard.operational.timeouts} afate të kaluara</p>
            <p className={s.muted}>Vonesa p50 {scorecard.operational.latencyMs.p50?.toFixed(0) ?? "—"} ms · p95 {scorecard.operational.latencyMs.p95?.toFixed(0) ?? "—"} ms (— = mostër e vogël)</p>
            <p className={s.muted}>Kosto {scorecard.operational.costUsd === null ? "e panjohur (pa çmim për modelin)" : `$${scorecard.operational.costUsd.toFixed(4)}`} · {scorecard.operational.modelCalls} thirrje ({scorecard.operational.replayedCalls} të riprodhuara)</p>
            <h3>Dështimet sipas shtresës</h3>
            {scorecard.failures.length ? <ul className={s.muted}>{scorecard.failures.map(f => <li key={f.layer}>{f.layer}: {f.verified} të verifikuara, {f.suspected} të dyshuara</li>)}</ul> : <p className={s.muted}>Asnjë.</p>}
            <p><Link href={`${ROOT}/cost?run=${encodeURIComponent(m.id)}`}>Hap zbërthimin e kostos</Link></p>
          </section>
          </div>
        </div>
        {!reviews.ok && <StorageNotice code={reviews.code} />}
        {calibration && <section className={`panel section-pad ${s.card}`}>
          <h2 id="kalibrimi">Kalibrimi i gjykuesit</h2>
          <p className={s.muted}>{calibration.calibrated ? `I kalibruar: κ ${calibration.kappa?.toFixed(2)} mbi ${calibration.reviewed} rishikime (përputhje ${pct(calibration.agreement)}).` : `I pakalibruar: ${calibration.reviewed} rishikime të përdorshme. Rezultatet e gjykuesit mbeten paraprake.`}</p>
          {judged.length > 0 && <p><Link href={`?review=1`}>Rishiko {judged.length} kërkesa të gjykuara</Link> <span className={s.muted}>(pa parë vendimin e gjykuesit)</span></p>}
        </section>}
        {query.review && judged.length > 0 && <section className={`panel section-pad ${s.card}`}>
          <h2>Rishikimi njerëzor</h2>
          <p className={s.muted}>Lexo përgjigjen dhe kërkesën; jep vendimin tënd. Vendimi i gjykuesit nuk shfaqet, që të mos ndikojë.</p>
          {judged.slice(0, 10).map(({ a, t, r, key }) => <form key={key} action={reviewAction} className={s.form}>
            <strong>{a.scenarioId} · radha {t.index + 1}</strong>
            <span>{statements.get(`${a.scenarioId}/${r.id}`) ?? r.id}</span>
            <blockquote className={s.notice}>{t.observation.text ? anonymizeConversation([{ from: "agent", text: t.observation.text }]).messages[0]?.text : "(pa tekst)"}</blockquote>
            {["runId", "scenarioId", "scenarioHash", "attempt", "turn", "requirementId"].map(name => <input key={name} type="hidden" name={name}
              value={String({ runId: m.id, scenarioId: a.scenarioId, scenarioHash: a.scenarioHash, attempt: a.attempt, turn: t.index, requirementId: r.id }[name])} />)}
            <div className={s.row}>{([["pass", "Plotësohet"], ["fail", "Nuk plotësohet"], ["unsure", "Nuk jam i sigurt"]] as const).map(([v, label]) =>
              <label key={v} className={s.row}><input type="radio" name="outcome" value={v} required />{label}</label>)}</div>
            <label>Shënim (opsional)<input name="note" maxLength={2000} /></label>
            <div><button className="btn btn-primary" type="submit">Ruaj rishikimin</button></div>
          </form>)}
        </section>}
        <section className={`panel section-pad ${s.card}`}>
          <h2>Skenarët</h2>
          <p className={s.muted}>Hap rreshtin e skenarit për të parë kërkesat dhe rezultatin e ruajtur.</p>
          <div className={s.scroll}><table className={s.table}><thead><tr><th>Skenari</th><th>Rezultati</th><th>Diagnoza</th><th className="num">ms</th></tr></thead><tbody>
            {run.attempts.map(a => <tr id={attemptAnchor(a.scenarioId, a.attempt)} key={attemptAnchor(a.scenarioId, a.attempt)}><td><Link href={scenarioHref(a.scenarioId, m.id)}>{titles.get(a.scenarioId) ?? a.scenarioId}</Link>{run.meta.repeats > 1 ? ` #${a.attempt}` : ""}<div><code className={s.id}>{a.scenarioId}</code></div></td>
              <td><OutcomeBadge outcome={a.outcome} />
                {!query.review && a.turns.some(t => t.requirements.length) && <details className={s.disclosure}><summary>Kërkesat</summary>
                  <ul className={s.items}>{a.turns.flatMap(t => t.requirements.map(r => <li key={`${t.index}/${r.id}`}>
                    <OutcomeBadge outcome={r.outcome} /> <code>{r.id}</code>{r.critical && " · Kritike"}
                    {statements.has(`${a.scenarioId}/${r.id}`) && <div>{statements.get(`${a.scenarioId}/${r.id}`)}</div>}
                  </li>))}</ul>
                </details>}
              </td>
              <td className={s.muted}>{a.diagnoses.map(d => `${d.layer}${d.status === "suspected" ? " (e dyshuar)" : ""}: ${d.reason}`).join("; ").slice(0, 400)}</td>
              <td className="num">{Math.round(a.latencyMs)}</td></tr>)}
          </tbody></table></div>
        </section>
      </>;
    })()}
  </div>;
}
