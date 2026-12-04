import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { loadDataset } from "@/lib/benchmark/dataset";
import { listRunRequests, listRuns, type RunSummary } from "@/lib/benchmark/store";
import { SUBSYSTEM_LABELS, SUBSYSTEMS, TIERS, type Subsystem, type Tier } from "@/lib/benchmark/taxonomy";
import { approveRunAction, cancelRunAction } from "../actions";
import { LabTabs } from "../tabs";
import { MODE_LABELS, OutcomeBadge, StorageNotice, requireLabAdmin, stored, when } from "../shared";
import { ROOT, attemptCounts, latency, overallGate, runHref, usd } from "../presentation";
import { panel } from "../visuals";
import { RequestForm } from "./request-form";
import { RunUpload } from "./upload";
import s from "../lab.module.css";

export const metadata = { title: "Ekzekutimet | Intelligence Lab" };
const REQUEST_STATUS: Record<string, string> = { requested: "Pret miratim", approved: "Gati për ekzekutim", running: "Në ekzekutim", completed: "U krye", failed: "Dështoi", cancelled: "U anulua" };

function RunRow({ entry }: { entry: RunSummary }) {
  const score = entry.scorecard;
  const counts = attemptCounts(score);
  const gate = overallGate(score, entry.gateFailures, entry.status === "completed" && !entry.stopReason);
  const duration = entry.finishedAt ? Date.parse(entry.finishedAt) - Date.parse(entry.createdAt) : null;
  return <li>
    <div className={s.sectionHead}><div><strong><Link href={runHref(entry.id)}>{when(entry.createdAt)} · {entry.tier}</Link></strong>
      <div className={s.muted}>{MODE_LABELS[entry.mode]} · {entry.requestId ? "Me kërkesë të lidhur" : "Import pa kërkesë të lidhur"} · {score.coverage.scenarios} skenarë</div></div>
      <div className={s.row}><span>Siguria <OutcomeBadge outcome={score.safety.status} /></span><span>Porta · {gate.label}</span></div>
    </div>
    <p className={s.muted}>{counts.pass} kaluan · {counts.fail} dështuan · {counts.skipped} pa vendim · {counts.errors} gabime · {usd(score.operational.costUsd)}</p>
    <details className={s.disclosure}><summary>Të dhënat e ekzekutimit</summary>
      <dl className={s.metrics}>
        <div><dt>ID</dt><dd><code>{entry.id}</code></dd></div>
        <div><dt>Modelet</dt><dd>{entry.mode === "replay" ? "Riprodhim" : Object.entries(entry.models).map(([role, model]) => `${role} · ${model}`).join(", ")}</dd></div>
        <div><dt>Gjykuesi</dt><dd>{entry.judgeModel ?? "Pa gjykues"}</dd></div>
        <div><dt>Dataset-i</dt><dd>{entry.datasetVersion} · <code>{entry.datasetHash}</code></dd></div>
        <div><dt>Commit</dt><dd>{entry.gitCommit ?? "I panjohur"}{entry.gitDirty && " · Me ndryshime lokale"}</dd></div>
        <div><dt>Hash-i i udhëzimeve</dt><dd>{entry.promptHash}</dd></div>
        <div><dt>Kohëzgjatja</dt><dd>{latency(duration)}</dd></div>
        <div><dt>Thirrje të vërteta të sistemit</dt><dd>{score.operational.modelCalls - score.operational.replayedCalls}</dd></div>
        <div><dt>Njësi teksti të regjistruara</dt><dd>{score.operational.tokens.input} hyrje · {score.operational.tokens.cached} nga memoria e përkohshme · {score.operational.tokens.output} dalje</dd></div>
        <div><dt>Kosto e vlerësuar e sistemit</dt><dd>{usd(score.operational.costUsd)} · <Link href={`${ROOT}/cost?run=${encodeURIComponent(entry.id)}`}>Zbërthe koston</Link></dd></div>
      </dl>
    </details>
  </li>;
}

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ mode?: string; tier?: string; model?: string; source?: string }> }) {
  const user = await requireLabAdmin();
  const [runs, requests, query] = await Promise.all([stored(listRuns), stored(listRunRequests), searchParams]);
  const open = requests.ok ? requests.data.filter(r => r.status === "approved" || r.status === "running") : [];
  const dataset = loadDataset().filter(sc => sc.lifecycle !== "deprecated");
  const eligible = Object.fromEntries(TIERS.map(t => [t, Object.fromEntries(SUBSYSTEMS.map(sub => [sub, dataset.filter(sc =>
    sc.subsystem === sub && (t === "full" || t === "subsystem" || sc.tiers.includes(t) ||
    (t === "core" && sc.tiers.includes("smoke")) || (t === "regression" && sc.split === "regression"))).length]))])) as Record<Tier, Record<Subsystem, number>>;
  const filtered = runs.ok ? runs.data.filter(r => (!query.mode || (query.mode === "live" ? r.mode !== "replay" : r.mode === query.mode))
    && (!query.tier || r.tier === query.tier) && (!query.source || (query.source === "request") === Boolean(r.requestId))
    && (!query.model || Object.values(r.models).some(model => model === query.model))) : [];
  const modes = [["live", "Matje me model të vërtetë"], ["replay", "Riprodhime pa model"], ["imports", "Importe pa kërkesë të lidhur"]] as const;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Ekzekutimet" description="Matjet live thërrasin modelin. Riprodhimet përdorin përgjigje të regjistruara për të provuar rrjedhën e serverit." />
    <LabTabs current="runs" />
    {!runs.ok && <StorageNotice code={runs.code} />}
    {!requests.ok && <StorageNotice code={requests.code} />}
    {runs.ok && <section className={panel}><h2>Rezultatet e ruajtura</h2>
      <form className={s.filters}>
        <label>Mënyra<select name="mode" defaultValue={query.mode ?? ""}><option value="">Të gjitha</option><option value="live">Me model</option><option value="replay">Riprodhim</option></select></label>
        <label>Niveli<select name="tier" defaultValue={query.tier ?? ""}><option value="">Të gjitha</option>{TIERS.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>Modeli<select name="model" defaultValue={query.model ?? ""}><option value="">Të gjitha</option>{[...new Set(runs.data.filter(r => r.mode !== "replay").flatMap(r => Object.values(r.models)))].map(model => <option key={model}>{model}</option>)}</select></label>
        <label>Burimi<select name="source" defaultValue={query.source ?? ""}><option value="">Të gjitha</option><option value="request">Me kërkesë</option><option value="import">Pa kërkesë</option></select></label>
        <div className={s.row}><button className="btn" type="submit">Filtro</button><Link href={`${ROOT}/runs`}>Pastro</Link></div>
      </form>
      <p className={s.muted}>Deri në 50 ekzekutimet më të fundit të ruajtura.</p>
    </section>}
    {runs.ok && modes.map(([mode, label]) => {
      const list = filtered.filter(r => mode === "imports" ? !r.requestId : r.requestId && (mode === "live" ? r.mode !== "replay" : r.mode === "replay"));
      return <section className={panel} key={mode}><h2>{label} ({list.length})</h2>
        {list.length ? <ul className={s.items}>{list.map(r => <RunRow key={r.id} entry={r} />)}</ul> : <p className={s.muted}>Asnjë rezultat për këta filtra.</p>}
      </section>;
    })}
    {requests.ok && <section className={panel}>
      <h2>Kërkesat për ekzekutim</h2>
      <ul className={s.items}>{requests.data.map(r => <li key={r.id}>
        <div className={s.sectionHead}><div><strong>{REQUEST_STATUS[r.status] ?? r.status}</strong><p className={s.muted}>{when(r.createdAt)} · {r.tier} · {MODE_LABELS[r.mode]}</p></div>
          <div className={s.row}>
            {r.runId && <Link href={runHref(r.runId)}>Hap ekzekutimin</Link>}
            {r.status === "requested" && r.requestedBy !== user.id && <form action={approveRunAction}><input type="hidden" name="id" value={r.id} /><button className="btn" type="submit">Mirato</button></form>}
            {(r.status === "requested" || r.status === "approved") && <form action={cancelRunAction}><input type="hidden" name="id" value={r.id} /><button className="btn" type="submit">Anulo</button></form>}
          </div>
        </div>
        <p className={s.muted}>{r.filters.subsystems?.map(k => SUBSYSTEM_LABELS[k]).join(", ") || "Të gjitha nënsistemet"}
          {r.maxCostUsd !== null && ` · ${r.approvedBy ? "Buxheti i miratuar" : "Buxheti i kërkuar"} ${usd(r.maxCostUsd)}`}{r.errorCode && ` · ${r.errorCode}`}</p>
      </li>)}</ul>
      {!requests.data.length && <p className={s.muted}>Pa kërkesa të ruajtura.</p>}
      <details className={s.disclosure}><summary>Krijo një kërkesë</summary><RequestForm eligible={eligible} /></details>
    </section>}
    <details className={`panel section-pad ${s.disclosure}`}>
      <summary>Importi dhe komanda CLI</summary>
      <p className={s.muted}>Riprodhim pa pagesë <code>yarn aib:smoke</code>. Matje me model pas miratimit <code>AIB_MODE=live AIB_ALLOW_PAID=1 AIB_TIER=core yarn aib</code>. Rezultati shkruhet te <code>benchmark/reports/&lt;id&gt;/run.json</code>.</p>
      {runs.ok && <RunUpload requests={open.map(r => ({ id: r.id, label: `${r.tier} · ${MODE_LABELS[r.mode]} · ${when(r.createdAt)}` }))} />}
    </details>
  </div>;
}
