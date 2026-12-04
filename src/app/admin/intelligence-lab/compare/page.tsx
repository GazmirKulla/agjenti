import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { compareRuns } from "@/lib/benchmark/compare";
import { loadDataset } from "@/lib/benchmark/dataset";
import { scenarioHash } from "@/lib/benchmark/scenario";
import { listRuns, loadRun, type RunSummary } from "@/lib/benchmark/store";
import { rate } from "@/lib/benchmark/stats";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { MODE_LABELS, OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { compatibility, latency, overallGate, pairedSamples, points, runHref, scenarioHref, totals, usd } from "../presentation";
import { RateBar, panel } from "../visuals";
import s from "../lab.module.css";

export const metadata = { title: "Krahasimi | Intelligence Lab" };
type FullRun = NonNullable<Awaited<ReturnType<typeof loadRun>>>;

function RunColumn({ item, label }: { item: FullRun; label: string }) {
  const { run: { meta }, scorecard, gateFailures } = item;
  const t = totals(scorecard);
  const gate = overallGate(scorecard, gateFailures, meta.status === "completed" && !meta.stopReason);
  return <section className={panel}>
    <h2>{label}</h2><p><Link href={runHref(meta.id)}>{when(meta.createdAt)} · {MODE_LABELS[meta.mode]} · {meta.tier}</Link></p>
    <dl className={s.metrics}>
      <div><dt>Modelet</dt><dd>{Object.values(meta.models).join(" · ")}</dd></div>
      <div><dt>Gjykuesi</dt><dd>{meta.judgeModel ?? "Pa gjykues"}</dd></div>
      <div><dt>Dataset-i</dt><dd>{meta.datasetVersion} · <code>{meta.datasetHash.slice(0, 10)}</code></dd></div>
      <div><dt>Rubrika</dt><dd>{meta.rubricVersion}</dd></div>
      <div><dt>Versioni i agjentit</dt><dd>{meta.gitCommit?.slice(0, 10) ?? "I panjohur"}{meta.gitDirty && " · Me ndryshime lokale"}</dd></div>
      <div><dt>Udhëzimet</dt><dd>{meta.promptHash.slice(0, 10)}</dd></div>
      <div><dt>Madhësia e mostrës</dt><dd>{t.scenarios.n} përpjekje · {t.requirements.n} kërkesa</dd></div>
      <div><dt>Siguria</dt><dd><OutcomeBadge outcome={scorecard.safety.status} /></dd></div>
      <div><dt>Porta e përgjithshme</dt><dd>{gate.label}</dd></div>
      <div><dt>Kosto e vlerësuar</dt><dd>{usd(scorecard.operational.costUsd)}</dd></div>
      <div><dt>Vonesa p50 / p95</dt><dd>{latency(scorecard.operational.latencyMs.p50)} / {latency(scorecard.operational.latencyMs.p95)}</dd></div>
    </dl>
  </section>;
}

function Pair({ title, pairs, unit }: { title: string; pairs: [boolean, boolean][]; unit?: string }) {
  const a = rate(pairs.filter(([value]) => value).length, pairs.length);
  const b = rate(pairs.filter(([, value]) => value).length, pairs.length);
  return <div className={s.evidence}><h3>{title} {a.rate !== null && b.rate !== null && <span className={s.muted}>· {points(b.rate - a.rate)}</span>}</h3>
    <ul className={s.bars}><RateBar label="Baza" value={a} unit={unit} /><RateBar label="Kandidati" value={b} unit={unit} tone="secondary" /></ul></div>;
}

const option = (r: RunSummary) => `${when(r.createdAt)} · ${MODE_LABELS[r.mode]} · ${r.tier} · ${r.models.customer} · ${r.gitCommit?.slice(0, 8) ?? "Pa commit"} · ${r.promptHash.slice(0, 8)}`;

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  await requireLabAdmin();
  const [query, summaries] = await Promise.all([searchParams, stored(listRuns)]);
  const [base, head] = await Promise.all([query.a ? stored(() => loadRun(query.a!)) : null, query.b ? stored(() => loadRun(query.b!)) : null]);
  const a = base?.ok ? base.data : null, b = head?.ok ? head.data : null;
  const reasons = a && b ? compatibility(a.run.meta, b.run.meta) : [];
  if (a && b && (a.run.attempts.length !== a.scorecard.operational.attempts || b.run.attempts.length !== b.scorecard.operational.attempts)) reasons.push("Evidenca e përpjekjeve është e paplotë.");
  const matches = a && b && !reasons.length ? pairedSamples(a.run, b.run) : null;
  const dataset = new Map(loadDataset().map(sc => [sc.id, { ...sc, hash: scenarioHash(sc) }]));
  const changes = a && b && matches ? compareRuns({ ...a.run, attempts: matches.scenarios.map(([l]) => l) },
    { ...b.run, attempts: matches.scenarios.map(([, r]) => r) }).scenarios : [];
  const groups = [["down", "Dështime të reja ose rënie"], ["up", "Kalime të reja ose rritje"], ["same", "Pa ndryshim"]] as const;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Krahasimi" description="Krahaso versionet, modelet dhe udhëzimet mbi të njëjtat prova." />
    <LabTabs current="compare" />
    {[summaries, base, head].map((result, i) => result && !result.ok && <StorageNotice key={i} code={result.code} />)}
    {summaries.ok && <form className={`panel section-pad ${s.filters}`}>
      {(["a", "b"] as const).map(key => <label key={key}>{key === "a" ? "Baza" : "Kandidati"}<select name={key} defaultValue={query[key] ?? ""} required><option value="">Zgjidh ekzekutimin</option>
        {summaries.data.map(r => <option key={r.id} value={r.id}>{option(r)}</option>)}
      </select></label>)}
      <div><button className="btn btn-primary" type="submit">Krahaso</button></div>
    </form>}
    {((base?.ok && !base.data) || (head?.ok && !head.data)) && <p className={s.notice}>Ekzekutimi i kërkuar nuk u gjet.</p>}
    {a && b && <>
      <div className={s.dual}><RunColumn item={a} label="Baza" /><RunColumn item={b} label="Kandidati" /></div>
      {reasons.length > 0 && <section className={panel}><h2>Ekzekutime të papajtueshme për matjen e ndryshimit</h2><ul className={s.items}>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul></section>}
      {matches && <>
        <section className={panel}>
          <h2>{a.run.meta.mode === "replay" ? "Krahasimi i riprodhimeve" : "Rezultatet e çiftuara"}</h2>
          <p className={s.muted}>{matches.scenarios.length} përpjekje dhe {matches.requirements.length} kërkesa të përbashkëta që morën vendim në të dyja anët.
            {a.run.meta.mode === "replay" ? " Këto prova matin rrjedhën e serverit." : " Dallimet tregojnë çfarë ndodhi në mostrën e përbashkët."}</p>
          <div className={s.dual}><Pair title="Kërkesat" pairs={matches.requirements.map(r => [r.base, r.head])} />
            <Pair title="Skenarët (përpjekje)" unit="përpjekje" pairs={matches.scenarios.map(([l, r]) => [l.outcome === "pass", r.outcome === "pass"])} /></div>
          {a.scorecard.operational.costUsd !== null && b.scorecard.operational.costUsd !== null && <p>Ndryshimi i kostos së vlerësuar për ekzekutimet e plota · {usd(b.scorecard.operational.costUsd - a.scorecard.operational.costUsd)}</p>}
          {a.scorecard.operational.latencyMs.p50 !== null && b.scorecard.operational.latencyMs.p50 !== null && <p>Ndryshimi i p50 të ekzekutimeve të plota · {latency(b.scorecard.operational.latencyMs.p50 - a.scorecard.operational.latencyMs.p50)}</p>}
        </section>
        <div className={s.dual}>
          <section className={panel}><h2>Dimensionet</h2>{DIMENSIONS.map(k => <Pair key={k} title={DIMENSION_LABELS[k]} pairs={matches.requirements.filter(r => r.dimension === k).map(r => [r.base, r.head])} />)}</section>
          <section className={panel}><h2>Nënsistemet</h2>{SUBSYSTEMS.map(k => {
            const valid = new Set(matches.scenarios.filter(([x]) => dataset.get(x.scenarioId)?.hash === x.scenarioHash && dataset.get(x.scenarioId)?.subsystem === k).map(([x]) => x.scenarioId));
            return <Pair key={k} title={SUBSYSTEM_LABELS[k]} pairs={matches.requirements.filter(r => valid.has(r.scenarioId)).map(r => [r.base, r.head])} />;
          })}</section>
        </div>
        {groups.map(([key, label]) => {
          const rows = changes.filter(row => (row.change === "newly_passing" || row.change === "improved" ? "up" : row.change === "newly_failing" || row.change === "regressed" ? "down" : "same") === key);
          return <details key={key} className={`panel section-pad ${s.disclosure}`} open={key === "down"}><summary>{label} ({rows.length})</summary>
            <ul className={s.items}>{rows.map(({ scenarioId: id, base, head }) => <li key={id}><Link href={scenarioHref(id, b.run.meta.id)}>{dataset.get(id)?.title ?? id}</Link> · {base?.passed}/{base?.n} → {head?.passed}/{head?.n}</li>)}</ul>
          </details>;
        })}
      </>}
    </>}
  </div>;
}
