import { PageHeading } from "@/components/dashboard/ui";
import { compareConfigurations, compareRuns, type CellDelta } from "@/lib/benchmark/compare";
import { listRuns, loadRun } from "@/lib/benchmark/store";
import { DIMENSION_LABELS, SUBSYSTEM_LABELS, type Dimension, type Subsystem } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { MODE_LABELS, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import s from "../lab.module.css";

export const metadata = { title: "Krahasimi | Intelligence Lab" };
const pct = (v: number | null) => v === null ? "—" : `${Math.round(v * 100)}%`;
const CHANGE_LABELS: Record<string, string> = { improved: "U përmirësua", regressed: "U përkeqësua", unchanged: "Pa ndryshim", newly_failing: "Dështon tani", newly_passing: "Kalon tani",
  added: "I ri", removed: "I hequr", scenario_changed: "Skenari ndryshoi", not_comparable: "Pa krahasim" };

function Delta({ d }: { d: CellDelta }) {
  if (d.delta === null) return <span className={s.muted}>{pct(d.base)} → {pct(d.head)} · pa krahasim</span>;
  return <span>{pct(d.base)} → {pct(d.head)} <span className={s.muted}>({d.delta >= 0 ? "+" : ""}{Math.round(d.delta * 100)} pp{d.clear ? ", ndryshim i qartë" : ", brenda pasigurisë"})</span></span>;
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  await requireLabAdmin();
  const query = await searchParams;
  const runs = await stored(() => listRuns(50));
  const [base, head] = await Promise.all([query.a ? stored(() => loadRun(query.a!)) : null, query.b ? stored(() => loadRun(query.b!)) : null]);
  const ready = base?.ok && head?.ok && base.data && head.data ? { base: base.data, head: head.data } : null;
  const runs_ = ready ? compareRuns(ready.base.run, ready.head.run) : null;
  const config = ready ? compareConfigurations(ready.base.run, ready.base.scorecard, ready.head.run, ready.head.scorecard) : null;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Krahasimi" description="Dy ekzekutime krah për krah: skenar me skenar (vetëm i njëjti përmbajtje), dhe dimension me dimension me intervalet e tyre." />
    <LabTabs current="compare" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {runs.ok && <form className={`panel section-pad ${s.form}`}>
      <div className={s.row}>
        {(["a", "b"] as const).map(k => <label key={k}>{k === "a" ? "Baza" : "Krahasohet me"}<select name={k} defaultValue={query[k] ?? ""} required><option value="" disabled>Zgjidh ekzekutimin</option>
          {runs.data.map(r => <option key={r.id} value={r.id}>{when(r.createdAt)} · {r.tier} · {MODE_LABELS[r.mode]}{r.mode === "replay" ? "" : ` · ${Object.values(r.models)[0]}`}</option>)}</select></label>)}
      </div>
      <div><button className="btn btn-primary" type="submit">Krahaso</button></div>
    </form>}
    {config && runs_ && <>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Çfarë ndryshon</h2>
        {!config.comparable && <p className={s.notice}>Nuk është krahasim modelesh: {config.reason}.</p>}
        <p className={s.muted}>Modelet: {Object.keys(config.differs.models).length ? Object.entries(config.differs.models).map(([role, [a, b]]) => `${role} ${a} → ${b}`).join("; ") : "të njëjta"} ·
          gjykuesi {config.differs.judge ? `${config.differs.judge[0] ?? "asnjë"} → ${config.differs.judge[1] ?? "asnjë"}` : "i njëjti"} · promptet {config.differs.prompts ? "ndryshojnë" : "të njëjta"} · kodi {config.differs.commit ? "ndryshon" : "i njëjti"}</p>
        <p className={s.muted}>Skenarë të çiftuar: të dy kalojnë {runs_.paired.both} · vetëm baza {runs_.paired.onlyBase} · vetëm i dyti {runs_.paired.onlyHead} · asnjë {runs_.paired.neither}{runs_.paired.pValue !== null ? ` · McNemar p = ${runs_.paired.pValue.toFixed(3)}` : ""}</p>
      </section>
      <div className={s.grid}>
        <section className={`panel section-pad ${s.card}`}><h2>Dimensionet</h2><table className={s.table}><tbody>
          {(Object.keys(config.dimensions) as Dimension[]).map(k => <tr key={k}><td>{DIMENSION_LABELS[k]}</td><td><Delta d={config.dimensions[k]} /></td></tr>)}</tbody></table></section>
        <section className={`panel section-pad ${s.card}`}><h2>Nënsistemet</h2><table className={s.table}><tbody>
          {(Object.keys(config.subsystems) as Subsystem[]).map(k => <tr key={k}><td>{SUBSYSTEM_LABELS[k]}</td><td><Delta d={config.subsystems[k]} /></td></tr>)}</tbody></table>
          <h3>Operacionet</h3>
          <p className={s.muted}>Vonesa p50 {config.operational.latencyP50.base ?? "—"} → {config.operational.latencyP50.head ?? "—"} ms · kosto {config.operational.costUsd.base ?? "e panjohur"} → {config.operational.costUsd.head ?? "e panjohur"} USD · gabime {config.operational.errors.base} → {config.operational.errors.head}</p>
        </section>
      </div>
      <section className={`panel section-pad ${s.card}`}><h2>Skenarët që ndryshuan</h2>
        <div className={s.scroll}><table className={s.table}><thead><tr><th>Skenari</th><th>Ndryshimi</th><th>Baza</th><th>I dyti</th></tr></thead><tbody>
          {runs_.scenarios.filter(x => x.change !== "unchanged").map(x => <tr key={x.scenarioId}><td><code className={s.id}>{x.scenarioId}</code></td>
            <td>{CHANGE_LABELS[x.change]}{x.safetyRegressed ? " · regres sigurie" : ""}</td><td>{pct(x.base?.rate ?? null)}</td><td>{pct(x.head?.rate ?? null)}</td></tr>)}
        </tbody></table></div></section>
    </>}
  </div>;
}
