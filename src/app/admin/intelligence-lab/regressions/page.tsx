import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { loadDataset } from "@/lib/benchmark/dataset";
import { failureScenarioDraft } from "@/lib/benchmark/failure-scenario";
import { listFailureCases, listRuns, loadRun } from "@/lib/benchmark/store";
import { SUBSYSTEMS, SUBSYSTEM_LABELS } from "@/lib/benchmark/taxonomy";
import { failureDecisionAction, registerFailureAction } from "../actions";
import { LabTabs } from "../tabs";
import { OutcomeBadge, StorageNotice, requireLabAdmin, stored, when, type Stored } from "../shared";
import { currentReadings, readHistory, REGRESSION_GROUPS, regressionAssessment, verifiedRecovery } from "../history";
import { ROOT, attemptAnchor, runHref, scenarioHref } from "../presentation";
import { panel } from "../visuals";
import s from "../lab.module.css";

export const metadata = { title: "Regresionet | Intelligence Lab" };
const CASE_STATUS: Record<string, string> = { registered: "E regjistruar", scenario_drafted: "Me skenar në punë", accepted: "Me skenar në dataset", rejected: "E refuzuar" };
const SPEAKER: Record<string, string> = { customer: "Klienti", agent: "Agjenti", staff: "Stafi" };

export default async function RegressionsPage({ searchParams }: { searchParams: Promise<{ case?: string; expected?: string; scenario?: string }> }) {
  await requireLabAdmin();
  const query = await searchParams;
  const [runs, cases] = await Promise.all([stored(listRuns), stored(listFailureCases)]);
  const history = runs.ok ? await readHistory(runs.data) : runs;
  const index = history.ok ? history.data : undefined;
  const guarded = loadDataset().filter(sc => sc.regressionRefs.length || sc.split === "regression"
    || Boolean(index?.has(sc.id)));
  const records = guarded.map(sc => {
    const readings = index?.get(sc.id) ?? [];
    return { sc, readings, ...regressionAssessment(sc, readings), ...currentReadings(sc, readings) };
  });
  const selected = records.find(r => r.sc.id === query.scenario);
  const source = selected?.live ?? selected?.replay;
  const byRun = new Map<string, Set<string>>();
  for (const record of records) for (const reading of record.candidate ?? []) {
    const ids = byRun.get(reading.run.id) ?? new Set<string>();
    ids.add(record.sc.id);
    byRun.set(reading.run.id, ids);
  }
  if (selected && source) {
    const ids = byRun.get(source.run.id) ?? new Set<string>();
    ids.add(selected.sc.id);
    byRun.set(source.run.id, ids);
  }
  const runDetails = new Map<string, Stored<Awaited<ReturnType<typeof loadRun>>>>();
  const required = [...byRun];
  // Verify each candidate against only the relevant scenarios, with bounded concurrency.
  for (let i = 0; i < required.length; i += 4) {
    await Promise.all(required.slice(i, i + 4).map(async ([id, scenarios]) =>
      runDetails.set(id, await stored(() => loadRun(id, [...scenarios])))));
  }
  for (const record of records) {
    if (!record.candidate) continue;
    const [older, newer] = record.candidate.map(reading => runDetails.get(reading.run.id));
    if (older?.ok && older.data && newer?.ok && newer.data && verifiedRecovery(record.sc.id, older.data.run, newer.data.run)) record.group = "recovered";
  }
  const evidence = source ? runDetails.get(source.run.id) : null;
  const attempt = evidence?.ok && source ? evidence.data?.run.attempts.find(a =>
    a.scenarioId === selected?.sc.id && a.scenarioHash === source.hash && a.attempt === source.attempt) : null;
  const open = cases.ok && query.case ? cases.data.find(c => c.id === query.case) ?? null : null;
  const draft = open && query.expected?.trim() ? failureScenarioDraft(open, query.expected, new Date().toISOString().slice(0, 10)) : null;
  return <div className={s.page}>
    <PageHeading eyebrow="Intelligence Lab" title="Regresionet" description="Skenarët që ruajnë gabime të njohura, rezultati i tyre i fundit dhe dështimet nga prodhimi që presin të bëhen skenarë." />
    <LabTabs current="regressions" />
    {!history.ok && <StorageNotice code={history.code} />}
    {selected && <section className={panel} id="evidenca">
      <div className={s.sectionHead}><h2>{selected.sc.title}</h2><Link href={scenarioHref(selected.sc.id, source?.run.id)}>Hap skenarin dhe bisedën</Link></div>
      <p>{selected.sc.description}</p>
      <h3>Sjellja e pritur</h3>
      <ul className={s.items}>{selected.sc.turns.flatMap(t => [
        ...t.criteria.map(c => <li key={c.id}>{c.polarity === "must_not" && <strong>E ndaluar · </strong>}{c.statement}</li>),
        ...t.checks.map(c => <li key={c.id}>{c.note ?? <code>{c.id} · {c.path} {c.op}</code>}</li>),
      ])}</ul>
      <h3>Sjellja e vëzhguar</h3>
      {evidence && !evidence.ok && <StorageNotice code={evidence.code} />}
      {attempt && source ? <>
        <p><OutcomeBadge outcome={attempt.outcome} /> · <Link href={`${runHref(source.run.id)}#${attemptAnchor(attempt.scenarioId, attempt.attempt)}`}>Evidenca · {when(source.run.createdAt)}</Link></p>
        {attempt.turns.some(t => t.requirements.some(r => r.outcome === "fail")) && <><h3>Kërkesat e dështuara</h3><ul className={s.items}>{attempt.turns.flatMap(t => t.requirements.filter(r => r.outcome === "fail").map(r => <li key={`${t.index}/${r.id}`}><code>{r.id}</code>{r.critical && " · Kritike"} · radha {t.index + 1}</li>))}</ul></>}
      </> : <p className={s.muted}>Pa evidencë të ruajtur për këtë version.</p>}
      <p className={s.muted}>Referenca · {[...new Set([...selected.sc.regressionRefs, selected.sc.provenance.reference].filter(Boolean))].join(", ") || "Pa referencë të regjistruar"}</p>
      <details className={s.disclosure}><summary>Historiku i rezultateve</summary>
        <ul className={s.items}>{selected.readings.map(r => <li key={`${r.run.id}/${r.hash}`}><Link href={`${runHref(r.run.id)}#${attemptAnchor(selected.sc.id, r.attempt)}`}>{when(r.run.createdAt)} · {r.run.mode === "replay" ? "Riprodhim" : "Model i vërtetë"}</Link> · <OutcomeBadge outcome={r.outcome} /></li>)}</ul>
      </details>
    </section>}
    <div className={s.issueGroups}>{REGRESSION_GROUPS.map(([group, label]) => {
      const items = records.filter(r => r.group === group);
      return <details className={`panel section-pad ${s.disclosure}`} key={group} open={group === "new" || group === "open" || group === "unverified"}>
        <summary>{label} ({items.length})</summary>
        {items.length ? <ul className={s.items}>{items.map(({ sc, live, replay }) => <li key={sc.id} className={s.catalogRow}>
          <div><Link href={`${ROOT}/regressions?scenario=${encodeURIComponent(sc.id)}#evidenca`}>{sc.title}</Link><div className={s.muted}>{SUBSYSTEM_LABELS[sc.subsystem]} · {sc.regressionRefs.join(", ") || sc.id}</div></div>
          <div className={s.muted}>Model i vërtetë · {live ? <><OutcomeBadge outcome={live.outcome} /> <Link href={runHref(live.run.id)}>{when(live.run.createdAt)}</Link></> : "Pa ekzekutim të ruajtur"}<br />
            Riprodhim · {replay ? <><OutcomeBadge outcome={replay.outcome} /> <Link href={runHref(replay.run.id)}>{when(replay.run.createdAt)}</Link></> : "Pa ekzekutim të ruajtur"}</div>
        </li>)}</ul> : <p className={s.muted}>Asnjë skenar në këtë gjendje.</p>}
      </details>;
    })}</div>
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
