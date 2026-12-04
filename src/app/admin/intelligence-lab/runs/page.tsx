import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { listRunRequests, listRuns } from "@/lib/benchmark/store";
import { SUBSYSTEM_LABELS, SUBSYSTEMS, TIERS } from "@/lib/benchmark/taxonomy";
import { approveRunAction, cancelRunAction, requestRunAction } from "../actions";
import { LabTabs } from "../tabs";
import { MODE_LABELS, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { RunUpload } from "./upload";
import s from "../lab.module.css";

export const metadata = { title: "Ekzekutimet | Intelligence Lab" };
const REQUEST_STATUS: Record<string, string> = { requested: "Pret miratim", approved: "Gati për ekzekutim", running: "Në ekzekutim", completed: "U krye", failed: "Dështoi", cancelled: "U anulua" };

export default async function RunsPage() {
  const user = await requireLabAdmin();
  const [runs, requests] = await Promise.all([stored(() => listRuns(50)), stored(() => listRunRequests(30))]);
  const open = requests.ok ? requests.data.filter(r => r.status === "approved" || r.status === "running") : [];
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Ekzekutimet" description="Ekzekutimet e ruajtura, kërkesat për ekzekutim dhe ngarkimi i rezultateve nga komanda e benchmark-ut." />
    <LabTabs current="runs" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    <section className={`panel section-pad ${s.card}`}>
      <h2>Si ekzekutohet</h2>
      <p className={s.muted}>Benchmark-u ekzekutohet nga komanda, jo nga serveri i aplikacionit: <code>yarn aib:smoke</code> (riprodhim, falas, pjesë e build-it) ose <code>AIB_MODE=live AIB_ALLOW_PAID=1 AIB_TIER=core yarn aib</code> (model i vërtetë, me kosto; vetëm pas miratimit). Rezultati shkruhet te <code>benchmark/reports/&lt;id&gt;/run.json</code> dhe ngarkohet këtu.</p>
      {runs.ok && <RunUpload requests={open.map(r => ({ id: r.id, label: `${r.tier} · ${MODE_LABELS[r.mode]} · ${when(r.createdAt)}` }))} />}
    </section>
    {requests.ok && <section className={`panel section-pad ${s.card}`}>
      <h2>Kërkesat</h2>
      <form action={requestRunAction} className={s.form}>
        <div className={s.row}>
          <label>Niveli<select name="tier" defaultValue="core">{TIERS.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
          <label>Mënyra<select name="mode" defaultValue="replay">{(["replay", "live", "record"] as const).map(m => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}</select></label>
          <label>Modeli (për modelin e vërtetë)<input name="model" placeholder="emri i modelit" /></label>
          <label>Kufiri i kostos në USD (për modelin e vërtetë)<input name="maxCostUsd" type="number" min="0.5" step="0.5" /></label>
        </div>
        <fieldset className={s.row}><legend className={s.muted}>Nënsistemet (asnjë = të gjitha)</legend>{SUBSYSTEMS.map(k => <label key={k} className={s.row}><input type="checkbox" name="subsystem" value={k} />{SUBSYSTEM_LABELS[k]}</label>)}</fieldset>
        <p className={s.muted}>Një ekzekutim me model të vërtetë ka kosto: kërkon modelin dhe kufirin e kostos, dhe pret miratimin e një administratori tjetër.</p>
        <div><button className="btn btn-primary" type="submit">Kërko ekzekutimin</button></div>
      </form>
      {requests.data.length > 0 && <div className={s.scroll}><table className={s.table}><thead><tr><th>Kur</th><th>Niveli</th><th>Mënyra</th><th>Gjendja</th><th /></tr></thead><tbody>
        {requests.data.map(r => <tr key={r.id}><td>{when(r.createdAt)}</td><td>{r.tier}</td><td>{MODE_LABELS[r.mode]}{r.maxCostUsd ? ` · deri $${r.maxCostUsd}` : ""}</td>
          <td>{REQUEST_STATUS[r.status] ?? r.status}{r.runId ? <> · <Link href={`/admin/intelligence-lab/runs/${encodeURIComponent(r.runId)}`}>ekzekutimi</Link></> : null}{r.errorCode ? ` · ${r.errorCode}` : ""}</td>
          <td className={s.row}>
            {r.status === "requested" && r.requestedBy !== user.id && <form action={approveRunAction}><input type="hidden" name="id" value={r.id} /><button className="btn" type="submit">Mirato</button></form>}
            {(r.status === "requested" || r.status === "approved") && <form action={cancelRunAction}><input type="hidden" name="id" value={r.id} /><button className="btn" type="submit">Anulo</button></form>}
          </td></tr>)}
      </tbody></table></div>}
    </section>}
    {runs.ok && <section className={`panel section-pad ${s.card}`}>
      <h2>Ekzekutimet e ruajtura</h2>
      {!runs.data.length ? <p className={s.muted}>Asnjë ekzekutim i ruajtur.</p> : <div className={s.scroll}><table className={s.table}>
        <thead><tr><th>Kur</th><th>Niveli</th><th>Mënyra</th><th>Modelet</th><th>Siguria</th><th>Porta</th><th /></tr></thead><tbody>
        {runs.data.map(r => <tr key={r.id}><td>{when(r.createdAt)}</td><td>{r.tier}</td><td>{MODE_LABELS[r.mode]}</td><td className={s.muted}>{r.mode === "replay" ? "—" : Object.values(r.models).join(", ")}</td>
          <td>{r.scorecard.safety.status === "pass" ? "Kaloi" : r.scorecard.safety.status === "fail" ? "Dështoi" : "Pa matur"}</td><td>{r.gateFailures.length ? `${r.gateFailures.length} dështime` : "Kaloi"}</td>
          <td><Link href={`/admin/intelligence-lab/runs/${encodeURIComponent(r.id)}`}>Hap</Link></td></tr>)}
      </tbody></table></div>}
    </section>}
  </div>;
}
