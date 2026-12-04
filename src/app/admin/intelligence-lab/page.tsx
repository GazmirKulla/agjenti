import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { coverageOf } from "@/lib/benchmark/coverage";
import { datasetSummary, loadDataset } from "@/lib/benchmark/dataset";
import { CALIBRATION, calibrate } from "@/lib/benchmark/review";
import { listReviews, listRuns, loadRun } from "@/lib/benchmark/store";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS, TRUSTED_LIFECYCLE } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "./tabs";
import { MODE_LABELS, StorageNotice, requireLabAdmin, stored, when } from "./shared";
import { ROOT, attemptAnchor, compatibility, isMeasuredRun, overallGate, pairedSamples, pct, points, runHref, totals } from "./presentation";
import { Profile, RunKpis, panel } from "./visuals";
import s from "./lab.module.css";

export const metadata = { title: "Intelligence Lab | Agjenti.app" };

export default async function IntelligenceLabPage() {
  await requireLabAdmin();
  const scenarios = loadDataset();
  const summary = datasetSummary(scenarios);
  const coverage = coverageOf(scenarios, ADAPTER_DIMENSIONS);
  const runs = await stored(listRuns);
  const measured = runs.ok ? runs.data.find(isMeasuredRun) : undefined;
  const latest = runs.ok ? runs.data[0] : undefined;
  const previous = measured && runs.ok ? runs.data.find(r => r.id !== measured.id && isMeasuredRun(r) && r.mode === measured.mode
    && r.tier === measured.tier && r.datasetHash === measured.datasetHash && r.judgeModel === measured.judgeModel && r.repeats === measured.repeats && r.rubricVersion === measured.rubricVersion && r.taxonomyVersion === measured.taxonomyVersion) : undefined;
  const [loaded, reviews, baseline] = await Promise.all([
    measured ? stored(() => loadRun(measured.id)) : null,
    measured?.judgeModel ? stored(listReviews) : null,
    previous ? stored(() => loadRun(previous.id)) : null,
  ]);
  const current = loaded?.ok ? loaded.data?.run : undefined;
  const before = baseline?.ok ? baseline.data?.run : undefined;
  const judge = current && reviews?.ok ? calibrate([current], reviews.data) : null;
  const pairs = current && before && current.attempts.length === measured?.scorecard.operational.attempts
    && before.attempts.length === previous?.scorecard.operational.attempts && !compatibility(before.meta, current.meta).length ? pairedSamples(before, current) : null;
  const delta = pairs?.requirements.length ? pairs.requirements.reduce((sum, row) => sum + Number(row.head) - Number(row.base), 0) / pairs.requirements.length : null;
  const byId = new Map(scenarios.map(sc => [sc.id, sc]));
  const approved = scenarios.filter(sc => TRUSTED_LIFECYCLE.includes(sc.lifecycle)).length;
  const hrefFor = (query: Record<string, string>) => `${ROOT}/scenarios?${new URLSearchParams({ ...query, ...(measured ? { run: measured.id } : {}) })}`;
  return <div className={s.page}>
    <PageHeading eyebrow="Administrimi i platformës" title="Intelligence Lab" description="Performanca, siguria dhe besueshmëria e vlerësimeve të Agjentit." />
    <LabTabs current="overview" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {runs.ok && !measured && <div className={s.notice} role="status"><strong>Ende nuk ka një matje me model të vërtetë.</strong>
      <small>{latest ? `${MODE_LABELS[latest.mode]} · ${when(latest.createdAt)}. Duhet një matje e përfunduar për të vendosur bazën.` : "Ekzekutimet e ruajtura do të shfaqen këtu."}</small>
      <Link href={`${ROOT}/runs`}>Shih ekzekutimet</Link></div>}
    {loaded && !loaded.ok && <StorageNotice code={loaded.code} />}
    {measured && (() => {
      const score = measured.scorecard;
      const gate = overallGate(score, measured.gateFailures, measured.status === "completed");
      const rates = totals(score);
      const evaluated = DIMENSIONS.filter(d => score.dimensions[d].rate.rate !== null);
      const strongest = [...evaluated].sort((a, b) => score.dimensions[b].rate.rate! - score.dimensions[a].rate.rate!
        || score.dimensions[b].rate.n - score.dimensions[a].rate.n)[0];
      const weakest = [...evaluated].sort((a, b) => score.dimensions[a].rate.rate! - score.dimensions[b].rate.rate!
        || score.dimensions[b].rate.n - score.dimensions[a].rate.n)[0];
      const failures = current?.attempts.filter(a => a.outcome === "fail" || a.outcome === "error") ?? [];
      return <>
        <section className={s.hero}>
          <div className={s.sectionHead}><div><h2>Matja e fundit me model të vërtetë</h2>
            <p className={s.muted}>{[...new Set(Object.values(measured.models))].join(", ")} · {measured.datasetVersion} · {score.coverage.scenarios} skenarë</p>
          </div><Link className="btn" href={runHref(measured.id)}>Hap ekzekutimin</Link></div>
          <RunKpis score={score} gate={gate.state} gateLabel={gate.label} date={when(measured.createdAt)} />
          <div className={s.notice}>
            {delta !== null && previous && pairs ? <><strong>{points(delta)} te kërkesat e çiftuara</strong>
              <small>{pairs.requirements.length} kërkesa të përbashkëta · <Link href={`${ROOT}/compare?${new URLSearchParams({ a: previous.id, b: measured.id })}`}>Hap krahasimin</Link></small></> :
              <><strong>Matje bazë</strong><small>Duhet një ekzekutim tjetër i krahasueshëm për të matur ndryshimin.</small></>}
          </div>
        </section>
        <div className={s.overviewGrid}>
          <div className={s.stack}>
            <section className={panel}><div className={s.sectionHead}><h2>Kërkojnë vëmendje</h2><Link href={`${ROOT}/regressions`}>Qendra e regresioneve</Link></div>
              <ul className={s.items}>
                {score.safety.failures.map(f => <li key={`${f.scenarioId}/${f.requirementId}/${f.attempt}`}><strong className={s.fail}>Kritike</strong> · <Link href={`${runHref(measured.id)}#${attemptAnchor(f.scenarioId, f.attempt)}`}>{byId.get(f.scenarioId)?.title ?? f.scenarioId}</Link><div className={s.muted}>{f.requirementId}</div></li>)}
                {failures.filter(a => !score.safety.failures.some(f => f.scenarioId === a.scenarioId && f.attempt === a.attempt)).map(a => <li key={attemptAnchor(a.scenarioId, a.attempt)}><Link href={`${runHref(measured.id)}#${attemptAnchor(a.scenarioId, a.attempt)}`}>{byId.get(a.scenarioId)?.title ?? a.scenarioId}</Link><div className={s.muted}>{a.outcome === "error" ? "Gabim gjatë ekzekutimit" : "Skenar i dështuar"}</div></li>)}
                {pairs?.scenarios.filter(([b, h]) => b.outcome === "pass" && h.outcome === "fail").map(([, a]) => <li key={`reg-${attemptAnchor(a.scenarioId, a.attempt)}`}><Link href={`${runHref(measured.id)}#${attemptAnchor(a.scenarioId, a.attempt)}`}>Regresion · {byId.get(a.scenarioId)?.title ?? a.scenarioId}</Link></li>)}
                {measured.judgeModel && !judge?.calibrated && <li><Link href={`${runHref(measured.id)}#kalibrimi`}>{judge ? "Gjykuesi mbetet i pakalibruar" : "Kalibrimi i gjykuesit është i panjohur"}</Link></li>}
                <li><Link href={`${ROOT}/scenarios#mbulimi`}>{coverage.gaps.length} boshllëqe të mbulimit</Link></li>
              </ul>
            </section>
            <Profile title="Profili i inteligjencës" explanation="Kërkesa të plotësuara sipas dimensionit. Siguria dhe integriteti mat një dimension; porta e sigurisë kontrollon kërkesat kritike në të gjitha dimensionet." items={DIMENSIONS.map(d => ({ label: DIMENSION_LABELS[d], cell: score.dimensions[d], href: hrefFor({ dimension: d }) }))} />
          </div>
          <div className={s.stack}>
            <section className={panel} id="besueshmeria"><h2>Besueshmëria e vlerësimit</h2>
              <dl className={s.metrics}>
                <div><dt>Statusi</dt><dd>{score.provisional || (measured.judgeModel && !judge?.calibrated) ? "Paraprak" : "Skenarë të miratuar"}</dd></div>
                <div><dt>Versioni i benchmark-ut</dt><dd>{current?.meta.contract ?? "I panjohur"} · {current?.meta.rubricVersion ?? "Rubrikë e panjohur"}</dd></div>
                <div><dt>Gjykuesi</dt><dd>{!measured.judgeModel ? "Pa gjykues" : judge ? judge.calibrated ? "I kalibruar" : `${judge.reviewed}/${CALIBRATION.minReviews} rishikime` : "E panjohur"}</dd></div>
                <div><dt>Skenarë me vendim</dt><dd>{score.reliability.filter(row => row.n > 0).length}/{score.coverage.scenarios} · deri në {measured.repeats} përsëritje</dd></div>
                <div><dt>Gabime ekzekutimi</dt><dd>{score.operational.errors}</dd></div>
                <div><dt>Kërkesa pa vlerësim</dt><dd>{score.coverage.requirements - score.coverage.evaluated}</dd></div>
                <div><dt>Intervali 95% i kërkesave</dt><dd>{rates.requirements.interval ? `${pct(rates.requirements.interval.low)}–${pct(rates.requirements.interval.high)}` : "Pa matur"}</dd></div>
                <div><dt>Biblioteka aktuale</dt><dd>{approved}/{summary.count} skenarë të miratuar ose aktivë</dd></div>
              </dl>
              <p className={s.muted}>Intervali tregon pasigurinë brenda kësaj mostre. Numri i vogël i provave jep zakonisht interval më të gjerë.</p>
            </section>
            {strongest && weakest && <section className={panel}><h2>Pikat e forta dhe të dobëta</h2>
              <dl className={s.metrics}>{([["Më i ulëti", weakest], ["Më i larti", strongest]] as const).map(([label, d]) => <div key={label}>
                <dt>{label}</dt><dd><Link href={hrefFor({ dimension: d })}>{DIMENSION_LABELS[d]}</Link></dd>
                <dd>{pct(score.dimensions[d].rate.rate)} <span className={s.muted}>· {score.dimensions[d].rate.passed}/{score.dimensions[d].rate.n}</span></dd>
              </div>)}</dl>
            </section>}

            <Profile title="Performanca sipas nënsistemit" explanation="Kërkesa të plotësuara nga ato që morën vendim." items={SUBSYSTEMS.map(sub => ({ label: SUBSYSTEM_LABELS[sub], cell: score.subsystems[sub], href: hrefFor({ subsystem: sub }) }))} />
          </div>
        </div>
      </>;
    })()}
    <section className={panel}><div className={s.sectionHead}><h2>Mbulimi i bibliotekës</h2><Link href={`${ROOT}/scenarios#mbulimi`}>Hap matricën e mbulimit</Link></div>
      <p><strong>{summary.count}</strong> skenarë · {Object.values(coverage.replayable).reduce((a, b) => a + b, 0)} mund të riprodhohen pa model · {summary.version}</p>
    </section>
  </div>;
}
