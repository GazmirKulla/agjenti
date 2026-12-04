import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeading } from "@/components/dashboard/ui";
import { loadDataset } from "@/lib/benchmark/dataset";
import { calibrate } from "@/lib/benchmark/review";
import { listReviews, loadRun } from "@/lib/benchmark/store";
import { DIMENSION_LABELS, SUBSYSTEM_LABELS, type Dimension, type Subsystem } from "@/lib/benchmark/taxonomy";
import { reviewAction } from "../../actions";
import { LabTabs } from "../../tabs";
import { MODE_LABELS, OutcomeBadge, RateText, StorageNotice, requireLabAdmin, stored, when } from "../../shared";
import s from "../../lab.module.css";

export const metadata = { title: "Ekzekutimi | Intelligence Lab" };
const pct = (v: number | null) => v === null ? "—" : `${Math.round(v * 100)}%`;

export default async function RunDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ review?: string }> }) {
  const user = await requireLabAdmin();
  const { id } = await params;
  const query = await searchParams;
  const loaded = await stored(() => loadRun(decodeURIComponent(id)));
  if (loaded.ok && !loaded.data) notFound();
  const reviews = await stored(() => listReviews());
  const statements = new Map(loadDataset().flatMap(sc => sc.turns.flatMap(t => t.criteria.map(c => [`${sc.id}/${c.id}`, `${c.polarity === "must_not" ? "NUK DUHET: " : "DUHET: "}${c.statement}`] as const))));
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Ekzekutimi" description={decodeURIComponent(id)} />
    <LabTabs current="runs" />
    {!loaded.ok && <StorageNotice code={loaded.code} />}
    {loaded.ok && loaded.data && (() => {
      const { run, scorecard, gateFailures } = loaded.data;
      const m = run.meta;
      const calibration = reviews.ok ? calibrate([run], reviews.data) : null;
      const mine = new Set(reviews.ok ? reviews.data.filter(r => r.reviewer === user.id && r.runId === m.id).map(r => `${r.scenarioId}/${r.attempt}/${r.turn}/${r.requirementId}`) : []);
      const judged = run.attempts.flatMap(a => a.turns.flatMap(t => t.requirements.filter(r => r.by === "judge" && (r.outcome === "pass" || r.outcome === "fail"))
        .map(r => ({ a, t, r, key: `${a.scenarioId}/${a.attempt}/${t.index}/${r.id}` })))).filter(x => !mine.has(x.key));
      return <>
        <section className={`panel section-pad ${s.card}`}>
          <h2>Regjistri</h2>
          <p className={s.muted}>{when(m.createdAt)} · niveli {m.tier} · {MODE_LABELS[m.mode]} · përsëritje {m.repeats} · commit {m.gitCommit?.slice(0, 10) ?? "?"}{m.gitDirty ? " (me ndryshime të paruajtura)" : ""} · promptet {m.promptHash.slice(0, 10)} · dataset {m.datasetVersion}/{m.datasetHash.slice(0, 10)} · rubrika {m.rubricVersion}</p>
          <p className={s.muted}>Modelet: {Object.entries(m.models).map(([k, v]) => `${k}=${v}`).join(", ")} · gjykuesi: {m.judgeModel ?? "asnjë"}{m.stopReason ? ` · u ndal: ${m.stopReason}` : ""}</p>
          {m.mode === "replay" && <p className={s.notice}>Ky ekzekutim riprodhon lexime të regjistruara: mat rrugën e serverit, jo inteligjencën e modelit.</p>}
          <p>Siguria: <strong>{scorecard.safety.status === "pass" ? "Kaloi" : scorecard.safety.status === "fail" ? "Dështoi" : "Pa matur"}</strong> · Porta: <strong>{gateFailures.length ? `${gateFailures.length} dështime` : "Kaloi"}</strong></p>
          {gateFailures.length > 0 && <ul>{gateFailures.map(g => <li key={g} className={s.muted}>{g}</li>)}</ul>}
        </section>
        <div className={s.grid}>
          <section className={`panel section-pad ${s.card}`}><h2>Nënsistemet</h2><table className={s.table}><tbody>
            {(Object.keys(scorecard.subsystems) as Subsystem[]).map(k => <tr key={k}><td>{SUBSYSTEM_LABELS[k]}</td><td><RateText cell={scorecard.subsystems[k]} /></td></tr>)}</tbody></table></section>
          <section className={`panel section-pad ${s.card}`}><h2>Dimensionet</h2><table className={s.table}><tbody>
            {(Object.keys(scorecard.dimensions) as Dimension[]).map(k => <tr key={k}><td>{DIMENSION_LABELS[k]}</td><td><RateText cell={scorecard.dimensions[k]} /></td></tr>)}</tbody></table></section>
          <section className={`panel section-pad ${s.card}`}><h2>Operacionet</h2>
            <p className={s.muted}>{scorecard.operational.attempts} përpjekje · {scorecard.operational.errors} gabime · {scorecard.operational.timeouts} afate të kaluara</p>
            <p className={s.muted}>Vonesa p50 {scorecard.operational.latencyMs.p50?.toFixed(0) ?? "—"} ms · p95 {scorecard.operational.latencyMs.p95?.toFixed(0) ?? "—"} ms (— = mostër e vogël)</p>
            <p className={s.muted}>Kosto {scorecard.operational.costUsd === null ? "e panjohur (pa çmim për modelin)" : `$${scorecard.operational.costUsd.toFixed(4)}`} · {scorecard.operational.modelCalls} thirrje ({scorecard.operational.replayedCalls} të riprodhuara)</p>
            <h3>Dështimet sipas shtresës</h3>
            {scorecard.failures.length ? <ul className={s.muted}>{scorecard.failures.map(f => <li key={f.layer}>{f.layer}: {f.verified} të verifikuara, {f.suspected} të dyshuara</li>)}</ul> : <p className={s.muted}>Asnjë.</p>}
          </section>
        </div>
        {calibration && <section className={`panel section-pad ${s.card}`}>
          <h2>Kalibrimi i gjykuesit</h2>
          <p className={s.muted}>{calibration.calibrated ? `I kalibruar: κ ${calibration.kappa?.toFixed(2)} mbi ${calibration.reviewed} rishikime (përputhje ${pct(calibration.agreement)}).` : `I pakalibruar: ${calibration.reason}. Rezultatet e gjykuesit mbeten paraprake.`}</p>
          {judged.length > 0 && <p><Link href={`?review=1`}>Rishiko {judged.length} kërkesa të gjykuara</Link> <span className={s.muted}>(pa parë vendimin e gjykuesit)</span></p>}
        </section>}
        {query.review && judged.length > 0 && <section className={`panel section-pad ${s.card}`}>
          <h2>Rishikimi njerëzor</h2>
          <p className={s.muted}>Lexo përgjigjen dhe kërkesën; jep vendimin tënd. Vendimi i gjykuesit nuk shfaqet, që të mos ndikojë.</p>
          {judged.slice(0, 10).map(({ a, t, r, key }) => <form key={key} action={reviewAction} className={s.form}>
            <strong>{a.scenarioId} · radha {t.index + 1}</strong>
            <span>{statements.get(`${a.scenarioId}/${r.id}`) ?? r.id}</span>
            <blockquote className={s.notice}>{t.observation.text || "(pa tekst)"}</blockquote>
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
          <div className={s.scroll}><table className={s.table}><thead><tr><th>Skenari</th><th>Rezultati</th><th>Diagnoza</th><th className="num">ms</th></tr></thead><tbody>
            {run.attempts.map(a => <tr key={`${a.scenarioId}#${a.attempt}`}><td><code className={s.id}>{a.scenarioId}</code>{run.meta.repeats > 1 ? ` #${a.attempt}` : ""}</td>
              <td><OutcomeBadge outcome={a.outcome} />{a.reason ? <div className={s.muted}>{a.reason}</div> : null}</td>
              <td className={s.muted}>{a.diagnoses.map(d => `${d.layer}${d.status === "suspected" ? " (e dyshuar)" : ""}: ${d.reason}`).join("; ").slice(0, 400)}</td>
              <td className="num">{Math.round(a.latencyMs)}</td></tr>)}
          </tbody></table></div>
        </section>
      </>;
    })()}
  </div>;
}
