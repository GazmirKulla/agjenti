import { notFound } from "next/navigation";
import { BackLink, PageHeading } from "@/components/dashboard/ui";
import { loadTest, type TestResult } from "@/lib/agent-testing/store";
import { LabTabs } from "../../tabs";
import { requireLabAdmin, when } from "../../shared";
import { ROOT } from "../../presentation";
import { panel } from "../../visuals";
import { cancelTestAction } from "../actions";
import { KeepFresh, Submit } from "../client";
import { ACTION, CONVERSATION, OPEN, STATUS, available, errorText, good, problemText, usd } from "../labels";
import lab from "../../lab.module.css";
import s from "./chat.module.css";

export const metadata = { title: "Testi i një biznesi | Intelligence Lab" };
const fine = (result: TestResult) => result.action === "passed" && result.conversation === "passed";
const tone = (outcome: string) => outcome === "passed" ? lab.pass : outcome === "failed" ? lab.fail : lab.none;
const effects = (value: { orders: number; bookings: number; total: string | null }) => [value.orders ? `${value.orders} porosi` : "", value.bookings ? `${value.bookings} rezervim` : "", value.orders && value.total ? value.total : ""].filter(Boolean).join(", ") || "asgjë";

function Conversation({ result }: { result: TestResult }) {
  const { detail } = result, doubts = detail.criteria.filter(item => item.outcome !== "pass");
  return <details className={panel} open={!fine(result)} id={result.scenarioId}>
    <summary className={s.summary}><h2>{detail.title}</h2><span className={lab.row}>
      <span className={`${lab.status} ${tone(result.action)}`}>Veprimi: {ACTION[result.action]}</span><span className={`${lab.status} ${tone(result.conversation)}`}>Biseda: {CONVERSATION[result.conversation]}</span></span></summary>
    <p className={lab.muted}>Pritej: {effects(detail.expected)} · U ruajt: {effects(detail.stored)} · {usd(result.costUsd)}</p>
    {detail.reason && <p>{errorText(detail.reason)}</p>}
    {(detail.problems.length > 0 || doubts.length > 0) && <ul className={s.why}>
      {detail.problems.map(code => <li key={code}>{problemText(code, detail)}</li>)}
      {doubts.map(item => <li key={item.label}><strong>{item.label}</strong>{item.outcome === "fail" ? "" : " (i pasigurt)"}{item.evidence ? `: “${item.evidence}”` : ""}</li>)}</ul>}
    <div className={s.chat}>{detail.transcript.map((line, i) => <div key={i} className={line.from === "customer" ? s.customer : s.agent}><span>{line.from === "customer" ? "Klienti" : "Agjenti"}</span>{line.text}</div>)}</div>
  </details>;
}

export default async function BusinessTestPage({ params }: { params: Promise<{ id: string }> }) {
  await requireLabAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const loaded = await available(() => loadTest(id));
  if (!loaded.ok) return <div className={lab.page}><LabTabs current="business" /><div className={lab.notice} role="status"><strong>Testi nuk u lexua.</strong><small>Provo përsëri pas pak.</small></div></div>;
  if (!loaded.data) notFound();
  const { run, snapshot, titles, results } = loaded.data, score = good(run), total = run.scenarioIds.length, open = OPEN.includes(run.status);
  const left = run.scenarioIds.filter(scenario => !results.some(result => result.scenarioId === scenario));
  const spent = run.costUsd ?? results.reduce((sum, result) => sum + result.costUsd, 0);
  return <div className={lab.page}>
    <BackLink href={`${ROOT}/business?business=${run.businessId}`}>Testimi i bizneseve</BackLink>
    <PageHeading eyebrow="Intelligence Lab" title={`Testi i ${run.business}`} description={`${when(run.createdAt)} · kopja e konfigurimit e ${when(snapshot.createdAt)}${run.runnerCommit ? ` · kodi ${run.runnerCommit}` : ""}`} />
    {open && <KeepFresh />}
    <section className={panel} aria-live="polite">
      <div className={lab.sectionHead}><h2>{run.cancelRequested && open ? "Po ndalet pas bisedës aktuale" : STATUS[run.status]}{run.status === "running" && `: ${score.done} nga ${total}`}</h2>
        {open && !run.cancelRequested && <form action={cancelTestAction}><input type="hidden" name="id" value={run.id} /><Submit busy="Po ndalet…">Ndalo</Submit></form>}</div>
      <div className={lab.track} role="progressbar" aria-label="Bisedat e kryera" aria-valuemin={0} aria-valuemax={total} aria-valuenow={score.done}><div className={lab.fill} style={{ width: `${Math.round(score.done / total * 100)}%` }} /></div>
      {run.errorCode && <p>{errorText(run.errorCode)}</p>}
      <dl className={lab.kpis}>
        <div className={lab.kpi}><dt>Veprimi në rregull</dt><dd>{score.action} / {score.actionOf}</dd><small>Nga baza e të dhënave</small></div>
        <div className={lab.kpi}><dt>Biseda në rregull</dt><dd>{score.conversation} / {score.conversationOf}</dd><small>E gjykuar nga një model</small></div>
        <div className={lab.kpi}><dt>Biseda të kryera</dt><dd>{score.done} / {total}</dd></div>
        <div className={lab.kpi}><dt>Kosto</dt><dd>{usd(spent)}</dd><small>Kufiri {usd(run.maxCostUsd)}</small></div>
      </dl>
    </section>
    {[...results].sort((a, b) => Number(fine(a)) - Number(fine(b))).map(result => <Conversation key={result.scenarioId} result={result} />)}
    {left.length > 0 && <section className={panel}><h2>{open ? "Presin radhën" : "Nuk u kryen"}</h2><ul className={lab.items}>{left.map(scenario => <li key={scenario}>{titles[scenario] ?? scenario}</li>)}</ul></section>}
  </div>;
}
