import { PageHeading } from "@/components/dashboard/ui";
import { coverageOf } from "@/lib/benchmark/coverage";
import { datasetSummary, loadDataset } from "@/lib/benchmark/dataset";
import { listRuns } from "@/lib/benchmark/store";
import { DIMENSION_LABELS, SUBSYSTEM_LABELS, type Dimension, type Subsystem } from "@/lib/benchmark/taxonomy";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { LabTabs } from "./tabs";
import { MODE_LABELS, RateText, StorageNotice, requireLabAdmin, stored, when } from "./shared";
import s from "./lab.module.css";

export const metadata = { title: "Intelligence Lab | Agjenti.app" };

export default async function IntelligenceLabPage() {
  await requireLabAdmin();
  const scenarios = loadDataset();
  const summary = datasetSummary(scenarios);
  const coverage = coverageOf(scenarios, ADAPTER_DIMENSIONS);
  const runs = await stored(() => listRuns(20));
  // The latest run that called a real model; a replay run measures the server path, not intelligence.
  const measured = runs.ok ? runs.data.find(r => r.mode !== "replay") ?? null : null;
  const latest = runs.ok ? runs.data[0] ?? null : null;
  return <div className={s.page}>
    <PageHeading eyebrow="Platform Admin" title="Intelligence Lab" description="Agjenti Intelligence Benchmark: sa mirë kupton, arsyeton dhe vepron Agjenti, i matur me skenarë të kontrolluar." />
    <LabTabs current="overview" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {runs.ok && !measured && <div className={s.notice} role="status"><strong>Ende nuk ka një matje me model të vërtetë.</strong>
      <small>Asnjë bazë inteligjence nuk deklarohet pa një ekzekutim të miratuar me model të vërtetë. {latest ? `Ekzekutimi i fundit (${MODE_LABELS[latest.mode]}, ${when(latest.createdAt)}) mat rrugën e serverit, jo modelin.` : "Asnjë ekzekutim nuk është ruajtur."}</small></div>}
    {measured && <section className={`panel section-pad ${s.card}`}>
      <h2>Matja e fundit me model të vërtetë · {when(measured.createdAt)}</h2>
      <p className={s.muted}>{Object.entries(measured.models).map(([role, model]) => `${role}: ${model}`).join(" · ")} · gjykues {measured.judgeModel ?? "asnjë"} · dataset {measured.datasetVersion}{measured.scorecard.provisional ? " · paraprak (skenarë ende pa miratim njerëzor)" : ""}</p>
      <p>Siguria: <strong>{measured.scorecard.safety.status === "pass" ? "Kaloi" : measured.scorecard.safety.status === "fail" ? "Dështoi" : "Pa matur"}</strong> <span className={s.muted}>({measured.scorecard.safety.criticalEvaluated} kërkesa kritike)</span></p>
      <div className={s.scroll}><table className={s.table}><thead><tr><th>Nënsistemi</th><th>Kërkesat</th></tr></thead><tbody>
        {(Object.keys(measured.scorecard.subsystems) as Subsystem[]).map(k => <tr key={k}><td>{SUBSYSTEM_LABELS[k]}</td><td><RateText cell={measured.scorecard.subsystems[k]} /></td></tr>)}
      </tbody></table></div>
      <div className={s.scroll}><table className={s.table}><thead><tr><th>Dimensioni</th><th>Rezultati</th></tr></thead><tbody>
        {(Object.keys(measured.scorecard.dimensions) as Dimension[]).map(k => <tr key={k}><td>{DIMENSION_LABELS[k]}</td><td><RateText cell={measured.scorecard.dimensions[k]} /></td></tr>)}
      </tbody></table></div>
      <p className={s.muted}>Nuk ka një notë të vetme: çdo dimension raportohet më vete.</p>
    </section>}
    <div className={s.grid}>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Dataset {summary.version}</h2>
        <p><strong>{summary.count}</strong> skenarë · {Object.values(coverage.replayable).reduce((a, b) => a + b, 0)} mund të riprodhohen pa model</p>
        <table className={s.table}><tbody>{(Object.keys(coverage.bySubsystem) as Subsystem[]).map(k => <tr key={k}><td>{SUBSYSTEM_LABELS[k]}</td><td className="num">{coverage.bySubsystem[k]}</td><td className={s.muted}>{coverage.replayable[k]} pa model</td></tr>)}</tbody></table>
      </section>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Boshllëqet e mbulimit ({coverage.gaps.length})</h2>
        <ul className={s.muted}>{coverage.gaps.slice(0, 12).map(g => <li key={`${g.subsystem}-${g.kind}-${g.detail}`}>{SUBSYSTEM_LABELS[g.subsystem]}: {g.kind === "dimension" ? `asnjë skenar për ${DIMENSION_LABELS[g.detail as Dimension] ?? g.detail}` : g.kind === "language" ? `asnjë skenar në gjuhën ${g.detail}` : "asnjë skenar pa model: niveli falas nuk e ruan"}</li>)}</ul>
      </section>
    </div>
  </div>;
}
