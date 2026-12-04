import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { loadDataset } from "@/lib/benchmark/dataset";
import { failureScenarioDraft } from "@/lib/benchmark/failure-scenario";
import { listFailureCases, listRuns, loadRun } from "@/lib/benchmark/store";
import { SUBSYSTEMS, SUBSYSTEM_LABELS, type Outcome } from "@/lib/benchmark/taxonomy";
import { failureDecisionAction, registerFailureAction } from "../actions";
import { LabTabs } from "../tabs";
import { OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import s from "../lab.module.css";

export const metadata = { title: "Regresionet | Intelligence Lab" };
const CASE_STATUS: Record<string, string> = { registered: "E regjistruar", scenario_drafted: "Me skenar në punë", accepted: "Me skenar në dataset", rejected: "E refuzuar" };
const SPEAKER: Record<string, string> = { customer: "Klienti", agent: "Agjenti", staff: "Stafi" };

export default async function RegressionsPage({ searchParams }: { searchParams: Promise<{ case?: string; expected?: string }> }) {
  await requireLabAdmin();
  const query = await searchParams;
  const guarded = loadDataset().filter(x => x.regressionRefs.length || x.split === "regression");
  const runs = await stored(() => listRuns(10));
  // The latest outcome of each regression scenario, from the newest stored run that ran it.
  const latest = new Map<string, { outcome: Outcome; runId: string; at: string }>();
  if (runs.ok) for (const summary of runs.data) {
    const loaded = await stored(() => loadRun(summary.id));
    if (!loaded.ok || !loaded.data) continue;
    for (const a of loaded.data.run.attempts) if (!latest.has(a.scenarioId) && a.attempt === 1) latest.set(a.scenarioId, { outcome: a.outcome, runId: summary.id, at: summary.createdAt });
    if (guarded.every(x => latest.has(x.id))) break;
  }
  const cases = await stored(() => listFailureCases(50));
  const open = cases.ok && query.case ? cases.data.find(c => c.id === query.case) ?? null : null;
  const draft = open && query.expected?.trim() ? failureScenarioDraft(open, query.expected, new Date().toISOString().slice(0, 10)) : null;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Regresionet" description="Skenarët që ruajnë gabime të njohura, rezultati i tyre i fundit dhe dështimet nga prodhimi që presin të bëhen skenarë." />
    <LabTabs current="regressions" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    <section className={`panel section-pad ${s.card}`}>
      <h2>Skenarët e regresionit ({guarded.length})</h2>
      <div className={s.scroll}><table className={s.table}><thead><tr><th>Skenari</th><th>Ruan</th><th>Rezultati i fundit</th></tr></thead><tbody>
        {guarded.map(x => { const l = latest.get(x.id); return <tr key={x.id}>
          <td><Link href={`/admin/intelligence-lab/scenarios?id=${encodeURIComponent(x.id)}`}>{x.title}</Link><div className={s.muted}><code className={s.id}>{x.id}</code></div></td>
          <td className={s.muted}>{x.regressionRefs.join(", ") || "—"}</td>
          <td>{l ? <><OutcomeBadge outcome={l.outcome} /> <Link className={s.muted} href={`/admin/intelligence-lab/runs/${encodeURIComponent(l.runId)}`}>{when(l.at)}</Link></> : <span className={s.muted}>Pa ekzekutim të ruajtur</span>}</td></tr>; })}
      </tbody></table></div>
    </section>
    {!cases.ok ? null : <>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Regjistro një dështim nga prodhimi</h2>
        <p className={s.muted}>Ngjit bisedën, një mesazh për rresht: <code>K:</code> klienti, <code>A:</code> agjenti, <code>S:</code> stafi. Email-et, linket dhe numrat e gjatë (telefona, llogari) zëvendësohen vetë; emrat, vendet dhe çdo gjë tjetër që identifikon dikë shënoji te fusha përkatëse. Ruhet vetëm versioni i anonimizuar.</p>
        <form action={registerFailureAction} className={s.form}>
          <label>Nënsistemi<select name="subsystem" defaultValue="customer">{SUBSYSTEMS.map(k => <option key={k} value={k}>{SUBSYSTEM_LABELS[k]}</option>)}</select></label>
          <label>Çfarë shkoi keq<textarea name="description" required maxLength={2000} rows={2} /></label>
          <label>Biseda<textarea name="conversation" required rows={8} placeholder={"K: ...\nA: ..."} /></label>
          <label>Emra dhe fjalë për t’u fshehur (me presje ose një për rresht)<textarea name="marked" rows={2} /></label>
          <div className={s.row}><label>Kodi i dështimit (opsional)<input name="failureCode" maxLength={120} placeholder="reply:empty_process_reply" /></label>
            <label>ID e biznesit (opsionale, për ndjekje)<input name="businessId" maxLength={36} /></label></div>
          <div><button className="btn btn-primary" type="submit">Regjistro</button></div>
        </form>
      </section>
      <section className={`panel section-pad ${s.card}`}>
        <h2>Dështimet e regjistruara ({cases.data.length})</h2>
        {!cases.data.length ? <p className={s.muted}>Asnjë.</p> : <table className={s.table}><thead><tr><th>Kur</th><th>Nënsistemi</th><th>Përshkrimi</th><th>Gjendja</th></tr></thead><tbody>
          {cases.data.map(c => <tr key={c.id}><td>{when(c.createdAt)}</td><td>{SUBSYSTEM_LABELS[c.subsystem]}</td>
            <td><Link href={`?case=${c.id}`}>{c.description.slice(0, 120)}</Link>{c.failureCode ? <div className={s.muted}>{c.failureCode}</div> : null}</td>
            <td>{CASE_STATUS[c.status] ?? c.status}{c.scenarioId ? <div className={s.muted}>{c.scenarioId}</div> : null}</td></tr>)}
        </tbody></table>}
      </section>
      {open && <section className={`panel section-pad ${s.card}`}>
        <h2>{open.description}</h2>
        <p className={s.muted}>Zëvendësime: {Object.entries(open.redactions).map(([k, n]) => `${k} ${n}`).join(" · ") || "asnjë"}. Lexoje: çdo gjë që identifikon dikë dhe nuk është zëvendësuar duhet regjistruar përsëri me të shënuar.</p>
        <ol>{open.messages.map((m, i) => <li key={i}><strong>{SPEAKER[m.from] ?? m.from}:</strong> {m.text}</li>)}</ol>
        <form className={s.form}>
          <input type="hidden" name="case" value={open.id} />
          <label>Çfarë duhej të ndodhte (bëhet kriteri i skenarit)<textarea name="expected" required rows={2} defaultValue={query.expected ?? ""} /></label>
          <div><button className="btn" type="submit">Krijo skicën e skenarit</button></div>
        </form>
        {draft && <>
          <p className={s.muted}>Skica nuk hyn në asnjë ekzekutim: shtoji të dhënat sintetike të biznesit (produkte, njohuri) dhe vendose te një skedar i dataset-it pas rishikimit.</p>
          <pre className={s.notice} style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(draft, null, 1)}</pre>
        </>}
        <form action={failureDecisionAction} className={s.row}>
          <input type="hidden" name="id" value={open.id} />
          <label>ID e skenarit<input name="scenarioId" defaultValue={open.scenarioId ?? draft?.id ?? ""} /></label>
          <select name="status" defaultValue="scenario_drafted"><option value="scenario_drafted">Skenar në punë</option><option value="accepted">Skenari u shtua në dataset</option><option value="rejected">Refuzo</option></select>
          <button className="btn" type="submit">Ruaj vendimin</button>
        </form>
      </section>}
    </>}
  </div>;
}
