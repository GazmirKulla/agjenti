import Link from "next/link";
import { DataChart } from "@/components/charts/data-chart";
import { PageHeading } from "@/components/dashboard/ui";
import { type ChartData } from "@/lib/charts/model";
import { listRuns, type RunSummary } from "@/lib/benchmark/store";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { MODE_LABELS, OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { ROOT, attemptCounts, isMeasuredRun, overallGate, pct, runHref, totals } from "../presentation";
import { panel } from "../visuals";
import s from "../lab.module.css";

export const metadata = { title: "Evolucioni | Intelligence Lab" };
const short = new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Tirane" });
const cohort = (r: RunSummary) => r.rubricVersion && r.taxonomyVersion ?
  JSON.stringify([r.mode, r.tier, r.datasetVersion, r.datasetHash, r.rubricVersion, r.taxonomyVersion, r.judgeModel, r.repeats]) : r.id;
const percent = (value: number | null) => value === null ? null : Math.round(value * 1000) / 10;

function Trend({ runs, title, note, metrics }: { runs: RunSummary[]; title: string; note?: string; metrics: { label: string; value: (r: RunSummary) => number | null }[] }) {
  const series = metrics.map(({ label, value }, index) => ({ key: String(index), label, values: runs.map(value) }));
  const data: ChartData = { title, kind: "line", note, timezone: "Europe/Tirane",
    categories: runs.map((r, index) => ({ key: String(index), label: short.format(new Date(r.createdAt)) })), series };
  return <section className={panel}>
    <h2>{title}</h2>
    {series.some(row => row.values.some(n => n !== null)) ? <DataChart data={data} expandable={false} /> :
      <p className={s.muted}>Asnjë vlerë e disponueshme për përzgjedhjen.</p>}
  </section>;
}

export default async function EvolutionPage({ searchParams }: { searchParams: Promise<{ mode?: string; model?: string; dataset?: string; subsystem?: string; dimension?: string; cohort?: string; tier?: string }> }) {
  await requireLabAdmin();
  const [query, result] = await Promise.all([searchParams, stored(() => listRuns(100))]);
  const all = result.ok ? result.data : [];
  const replay = query.mode === "replay";
  const available = all.filter(r => !r.stopReason && (replay ? r.mode === "replay" && r.status === "completed" : isMeasuredRun(r)));
  const modelOptions = [...new Set(available.flatMap(r => Object.values(r.models)))];
  const versions = [...new Set(available.map(r => r.datasetVersion))];
  const tiers = [...new Set(available.map(r => r.tier))];
  const filtered = available.filter(r => (!query.model || Object.values(r.models).some(model => model === query.model))
    && (!query.dataset || r.datasetVersion === query.dataset) && (!query.tier || r.tier === query.tier));
  const selected = filtered.find(r => r.id === query.cohort) ?? filtered[0];
  const runs = selected ? filtered.filter(r => cohort(r) === cohort(selected)).reverse() : [];
  const regressions = new Map(runs.map((run, index) => {
    const prior = runs[index - 1];
    if (!prior) return [run.id, null] as const;
    const baseline = new Map(prior.scorecard.reliability.map(r => [r.scenarioId, r]));
    const paired = run.scorecard.reliability.filter(r => r.n === run.repeats && baseline.get(r.scenarioId)?.n === r.n);
    const count = paired.filter(r => baseline.get(r.scenarioId)?.passed === r.n && r.passed < r.n).length;
    return [run.id, paired.length ? { count, sample: paired.length } : null] as const;
  }));
  const groups = [...new Map([...filtered].reverse().map(r => [cohort(r), r])).values()].reverse();
  const dimension = DIMENSIONS.find(d => d === query.dimension) ?? "language";
  const subsystem = SUBSYSTEMS.find(sub => sub === query.subsystem) ?? "customer";
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Evolucioni" description="Matjet historike sipas konfigurimit të vlerësimit dhe fushës së provës." />
    <LabTabs current="evolution" />
    {!result.ok && <StorageNotice code={result.code} />}
    {result.ok && <>
      <nav className={s.row} aria-label="Mënyra e ekzekutimit"><Link className="btn" aria-current={!replay ? "page" : undefined} href="?mode=live">Model i vërtetë</Link><Link className="btn" aria-current={replay ? "page" : undefined} href="?mode=replay">Riprodhim</Link></nav>
      {replay && <p className={s.notice}>Historiku i riprodhimeve mat rrjedhën e serverit me përgjigje të regjistruara.</p>}
      <form className={`panel section-pad ${s.filters}`}>
        <input type="hidden" name="mode" value={replay ? "replay" : "live"} />
        <label>Modeli<select name="model" defaultValue={query.model ?? ""}><option value="">Të gjithë</option>{modelOptions.map(m => <option key={m}>{m}</option>)}</select></label>
        <label>Versioni i dataset-it<select name="dataset" defaultValue={query.dataset ?? ""}><option value="">Të gjitha</option>{versions.map(v => <option key={v}>{v}</option>)}</select></label>
        <label>Niveli<select name="tier" defaultValue={query.tier ?? ""}><option value="">Të gjitha</option>{tiers.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>Nënsistemi<select name="subsystem" defaultValue={subsystem}>{SUBSYSTEMS.map(k => <option key={k} value={k}>{SUBSYSTEM_LABELS[k]}</option>)}</select></label>
        <label>Dimensioni<select name="dimension" defaultValue={dimension}>{DIMENSIONS.map(k => <option key={k} value={k}>{DIMENSION_LABELS[k]}</option>)}</select></label>
        <label>Konfigurimi<select name="cohort" defaultValue={selected?.id ?? ""}><option value="">Më i fundit</option>{groups.map(r => <option key={r.id} value={r.id}>{r.tier} · {r.datasetHash.slice(0, 8)} · {r.judgeModel ?? "Pa gjykues"} · {when(r.createdAt)}</option>)}</select></label>
        <div><button className="btn" type="submit">Filtro</button></div>
      </form>
      {!runs.length && <p className={s.notice}>Asnjë ekzekutim i përfunduar për këta filtra.</p>}
    </>}
    {selected && <>
      <section className={panel}>
        <h2>{runs.length === 1 ? "Matje bazë" : "Seria e zgjedhur"}</h2>
        <p>{runs.length === 1 ? "Kjo seri ka një pikë. Duhet një ekzekutim tjetër i krahasueshëm për të matur ndryshimin." : `${runs.length} ekzekutime me të njëjtën fushë, rubrikë, gjykues dhe numër përsëritjesh.`}</p>
        <p className={s.muted}>Çdo pikë ka mostrën e vet të vlerësuar. Për ndryshimin mbi kërkesa të çiftuara përdor faqen e krahasimit.</p>
        {runs.length > 1 && <Link href={`${ROOT}/compare?${new URLSearchParams({ a: runs.at(-2)!.id, b: runs.at(-1)!.id })}`}>Krahaso dy matjet e fundit</Link>}
      </section>
      <div className={s.dual}>
        <Trend runs={runs} title="Kalueshmëria (%)" metrics={[
          { label: "Kërkesa", value: r => percent(totals(r.scorecard).requirements.rate) },
          { label: "Përpjekje skenarësh", value: r => percent(totals(r.scorecard).scenarios.rate) },
        ]} />
        <Trend runs={runs} title="Profili i zgjedhur (%)" metrics={[
          { label: `Dimensioni · ${DIMENSION_LABELS[dimension]}`, value: r => percent(r.scorecard.dimensions[dimension].rate.rate) },
          { label: `Nënsistemi · ${SUBSYSTEM_LABELS[subsystem]}`, value: r => percent(r.scorecard.subsystems[subsystem].rate.rate) },
        ]} />
        <Trend runs={runs} title="Kostoja e vlerësuar e sistemit (USD)" metrics={[{ label: "USD", value: r => r.scorecard.operational.costUsd }]} />
        <Trend runs={runs} title="Regresione të reja (skenarë)" note="Një regresion numërohet kur skenari kaloi çdo përsëritje në matjen paraardhëse dhe dështoi të paktën një herë në matjen pasuese, me mostra të plota." metrics={[{ label: "Skenarë", value: r => regressions.get(r.id)?.count ?? null }]} />
        <Trend runs={runs} title="Vonesa e skenarëve (ms)" metrics={[
          { label: "Medianë", value: r => r.scorecard.operational.latencyMs.p50 },
          { label: "p95", value: r => r.scorecard.operational.latencyMs.p95 },
        ]} />
      </div>
      <section className={panel}><div className={s.sectionHead}><h2>Historiku i sigurisë dhe dështimeve</h2><Link href="/admin/intelligence-lab/regressions">Qendra e regresioneve</Link></div>
        <ul className={s.items}>{[...runs].reverse().map(r => {
          const counts = attemptCounts(r.scorecard);
          const regression = regressions.get(r.id);
          const gate = overallGate(r.scorecard, r.gateFailures, r.status === "completed");
          return <li className={s.catalogRow} key={r.id}><div><Link href={runHref(r.id)}>{when(r.createdAt)} · {MODE_LABELS[r.mode]}</Link>
            <p className={s.muted}>{Object.values(r.models).join(", ")} · {r.scorecard.coverage.evaluated} kërkesa · {pct(totals(r.scorecard).requirements.rate)}</p>
          </div><div>Siguria <OutcomeBadge outcome={r.scorecard.safety.status} /> · {gate.label}<p className={s.muted}>{r.scorecard.safety.failures.length} dështime kritike · {counts.fail} përpjekje të dështuara · {counts.errors} gabime{regression && ` · ${regression.count} regresione nga ${regression.sample} skenarë të çiftuar`}</p></div></li>;
        })}</ul>
      </section>
    </>}
  </div>;
}
