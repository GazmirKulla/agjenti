import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { ADAPTER_DIMENSIONS } from "@/lib/benchmark/adapters-dimensions";
import { coverageOf } from "@/lib/benchmark/coverage";
import { loadDataset } from "@/lib/benchmark/dataset";
import { nearDuplicates } from "@/lib/benchmark/duplicates";
import { DIMENSIONS, DIMENSION_LABELS, SUBSYSTEMS, SUBSYSTEM_LABELS, type Subsystem } from "@/lib/benchmark/taxonomy";
import { LabTabs } from "../tabs";
import { requireLabAdmin } from "../shared";
import s from "../lab.module.css";

export const metadata = { title: "Skenarët | Intelligence Lab" };
const LIFECYCLE_LABELS: Record<string, string> = { draft: "Skicë", generated: "I gjeneruar", validated: "I validuar", reviewed: "I rishikuar", approved: "I miratuar", active: "Aktiv", deprecated: "I vjetruar" };

export default async function ScenariosPage({ searchParams }: { searchParams: Promise<{ subsystem?: string; id?: string }> }) {
  await requireLabAdmin();
  const query = await searchParams;
  const all = loadDataset();
  const coverage = coverageOf(all, ADAPTER_DIMENSIONS);
  const duplicates = nearDuplicates(all);
  const subsystem = SUBSYSTEMS.includes(query.subsystem as Subsystem) ? query.subsystem as Subsystem : null;
  const list = subsystem ? all.filter(x => x.subsystem === subsystem) : all;
  const open = query.id ? all.find(x => x.id === query.id) ?? null : null;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Skenarët" description="Biblioteka e skenarëve të repository-t, mbulimi sipas nënsistemit dhe dimensionit, dhe kontrolli për dublikata." />
    <LabTabs current="scenarios" />
    <section className={`panel section-pad ${s.card}`}>
      <h2>Mbulimi</h2>
      <p className={s.muted}>Numri i skenarëve për çdo nënsistem dhe dimension. Një kuti e kuqe është një dimension që përshtatësi e mat, por pa asnjë skenar. Kolona e fundit: skenarë që ekzekutohen pa model.</p>
      <div className={s.scroll}><table className={`${s.table} ${s.matrix}`}><thead><tr><th>Nënsistemi</th>{DIMENSIONS.map(d => <th key={d}>{DIMENSION_LABELS[d]}</th>)}<th>Pa model</th></tr></thead><tbody>
        {SUBSYSTEMS.map(sub => <tr key={sub}><td>{SUBSYSTEM_LABELS[sub]}</td>{DIMENSIONS.map(d => {
          const n = coverage.matrix[sub][d], measurable = ADAPTER_DIMENSIONS[sub].includes(d);
          return <td key={d} className={`num ${measurable && !n ? s.zero : ""}`} title={measurable ? undefined : "Përshtatësi nuk e mat"}>{measurable ? n : "·"}</td>;
        })}<td className="num">{coverage.replayable[sub]}</td></tr>)}
      </tbody></table></div>
      <p className={s.muted}>Gjuhët: {Object.entries(coverage.languages).map(([l, n]) => `${l} ${n}`).join(" · ")} · Ndarjet: {Object.entries(coverage.splits).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(" · ")}</p>
      <p className={s.muted}>Dublikata leksikore: {duplicates.length ? duplicates.map(d => `${d.a} ≈ ${d.b} (${d.similarity})`).join("; ") : "asnjë"}.</p>
    </section>
    {open && <section className={`panel section-pad ${s.card}`}>
      <h2>{open.title}</h2>
      <p className={s.muted}><code className={s.id}>{open.id}</code> · v{open.version} · {LIFECYCLE_LABELS[open.lifecycle]} · {open.split} · {open.tiers.join(", ")} · {open.languages.join(", ")} · {open.archetype}{open.regressionRefs.length ? ` · ruan ${open.regressionRefs.join(", ")}` : ""}</p>
      <p>{open.description}</p>
      {open.turns.map((t, i) => <div key={i} className={s.card}>
        <strong>Radha {i + 1}{t.replay ? ` · ${t.replay.length} lexime të regjistruara` : " · vetëm me model të vërtetë"}</strong>
        <pre className={s.muted} style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify(t.input, null, 1).slice(0, 1200)}</pre>
        {t.checks.length > 0 && <ul>{t.checks.map(c => <li key={c.id} className={s.muted}><code>{c.path}</code> {c.op}{c.value !== undefined ? ` ${JSON.stringify(c.value)}` : ""}{c.critical ? " · kritike" : ""}</li>)}</ul>}
        {t.criteria.length > 0 && <ul>{t.criteria.map(c => <li key={c.id}>{c.polarity === "must" ? "DUHET" : "NUK DUHET"}: {c.statement}{c.critical ? " · kritike" : ""}</li>)}</ul>}
      </div>)}
    </section>}
    <section className={`panel section-pad ${s.card}`}>
      <div className={s.row}><h2>Biblioteka ({list.length})</h2>
        <Link href="?">Të gjithë</Link>{SUBSYSTEMS.map(k => <Link key={k} href={`?subsystem=${k}`} aria-current={subsystem === k ? "page" : undefined}>{SUBSYSTEM_LABELS[k]}</Link>)}</div>
      <div className={s.scroll}><table className={s.table}><thead><tr><th>Skenari</th><th>Nënsistemi</th><th>Gjuhët</th><th>Ndarja</th><th>Gjendja</th><th>Pa model</th></tr></thead><tbody>
        {list.map(x => <tr key={x.id}><td><Link href={`?${subsystem ? `subsystem=${subsystem}&` : ""}id=${encodeURIComponent(x.id)}`}>{x.title}</Link><div className={s.muted}><code className={s.id}>{x.id}</code></div></td>
          <td>{SUBSYSTEM_LABELS[x.subsystem]}</td><td>{x.languages.join(", ")}</td><td>{x.split}</td><td>{LIFECYCLE_LABELS[x.lifecycle]}</td><td>{x.turns.every(t => t.replay) ? "Po" : "Jo"}</td></tr>)}
      </tbody></table></div>
    </section>
  </div>;
}
