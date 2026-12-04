import { DataChart } from "@/components/charts/data-chart";
import { PageHeading } from "@/components/dashboard/ui";
import { listRuns } from "@/lib/benchmark/store";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { MODE_LABELS, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import s from "../lab.module.css";

export const metadata = { title: "Evolucioni | Intelligence Lab" };
const short = (value: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", timeZone: "Europe/Tirane" }).format(new Date(value));

/**
 * How measured intelligence changes over time: only runs with a real model, on one tier, oldest first. A rate is
 * shown only where it was measured (null otherwise, never 0); a change of dataset is marked, since it is not a
 * change of intelligence.
 */
export default async function EvolutionPage({ searchParams }: { searchParams: Promise<{ tier?: string }> }) {
  await requireLabAdmin();
  const query = await searchParams;
  const runs = await stored(() => listRuns(100));
  const measured = runs.ok ? runs.data.filter(r => r.mode !== "replay") : [];
  const tiers = [...new Set(measured.map(r => r.tier))];
  const tier = tiers.includes(query.tier as never) ? query.tier! : tiers[0] ?? null;
  const series = measured.filter(r => r.tier === tier).reverse();
  const categories = series.map(r => ({ key: r.id, label: short(r.createdAt) }));
  const datasetChanges = series.filter((r, i) => i > 0 && r.datasetHash !== series[i - 1].datasetHash);
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Evolucioni" description="Si ndryshon inteligjenca e matur nga një ekzekutim me model të vërtetë te tjetri." />
    <LabTabs current="evolution" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {runs.ok && !series.length && <div className={s.notice} role="status"><strong>Ende nuk ka ekzekutime me model të vërtetë.</strong><small>Ekzekutimet me riprodhim matin rrugën e serverit dhe nuk shfaqen këtu.</small></div>}
    {tiers.length > 1 && <nav className={s.row}>{tiers.map(t => <a key={t} href={`?tier=${t}`} aria-current={t === tier ? "page" : undefined}>{t}</a>)}</nav>}
    {series.length > 0 && <>
      <section className={`panel section-pad ${s.card}`}>
        <DataChart data={{ title: `Nënsistemet (niveli ${tier})`, kind: "line", categories,
          series: SUBSYSTEMS.map(k => ({ key: k, label: SUBSYSTEM_LABELS[k], values: series.map(r => { const c = r.scorecard.subsystems[k]; return c.status === "not_evaluated" ? null : c.rate.rate === null ? null : Math.round(c.rate.rate * 100); }) })) }} />
      </section>
      <section className={`panel section-pad ${s.card}`}>
        <DataChart data={{ title: `Dimensionet (niveli ${tier})`, kind: "line", categories,
          series: DIMENSIONS.map(k => ({ key: k, label: DIMENSION_LABELS[k], values: series.map(r => { const c = r.scorecard.dimensions[k]; return c.status === "not_evaluated" ? null : c.rate.rate === null ? null : Math.round(c.rate.rate * 100); }) })) }} />
        <p className={s.muted}>Përqindje e kërkesave të plotësuara. Një pikë mungon kur dimensioni nuk u mat në atë ekzekutim.</p>
      </section>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Ekzekutimet</h2>
        <table className={s.table}><tbody>{series.map(r => <tr key={r.id}><td>{when(r.createdAt)}</td><td>{MODE_LABELS[r.mode]}</td><td className={s.muted}>{Object.values(r.models).join(", ")}</td>
          <td className={s.muted}>dataset {r.datasetVersion}{datasetChanges.includes(r) ? " · dataset-i ndryshoi" : ""}</td></tr>)}</tbody></table>
      </section>
    </>}
  </div>;
}
