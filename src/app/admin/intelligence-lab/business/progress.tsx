import type { LiveConversation, TestResult, TestRun } from "@/lib/agent-testing/store";
import { Elapsed } from "./client";
import { ACTION, CONVERSATION, OPEN, STATUS, errorText, good, problemText, usd } from "./labels";
import lab from "../lab.module.css";
import s from "./progress.module.css";

const panel = `panel section-pad ${lab.card}`; // As in ../visuals, which also holds server code.

const fine = (result: TestResult) => result.action === "passed" && result.conversation === "passed";
const tone = (outcome: string) => outcome === "passed" ? lab.pass : outcome === "failed" ? lab.fail : lab.none;
const effects = (value: { orders: number; bookings: number; total: string | null }) => [value.orders ? `${value.orders} porosi` : "", value.bookings ? `${value.bookings} rezervim` : "", value.orders && value.total ? value.total : ""].filter(Boolean).join(", ") || "asgjë";

const WAITS = { customer: "Klienti po shkruan…", agent: "Agjenti po përgatit përgjigjen…", judge: "Biseda mbaroi; po lexohet nga vlerësuesi…" };
const Chat = ({ lines }: { lines: LiveConversation["transcript"] }) => <div className={s.chat}>{lines.map((entry, i) => <div key={i} className={entry.from === "customer" ? s.customer : s.agent}><span>{entry.from === "customer" ? "Klienti" : "Agjenti"}</span>{entry.text}</div>)}</div>;

/** One line per conversation, in the order in which they take place, so the list does not move while the test runs. */
function Step({ state, title, note, result, live }: { state: "good" | "bad" | "running" | "waiting" | "missed"; title: string; note: string; result?: TestResult; live?: LiveConversation }) {
  const line = <><span className={s.mark} data-state={state} aria-hidden="true">{state === "good" ? "✓" : state === "bad" ? "!" : ""}</span><span className={s.title}>{title}<small>{note}</small></span></>;
  // Open from the start, so it is followed as it is written; whoever closes it keeps it closed.
  if (!result && live?.transcript.length) return <li className={s.step} data-state={state}><details open><summary className={s.line}>{line}</summary><div className={s.detail}><Chat lines={live.transcript} /></div></details></li>;
  if (!result) return <li className={s.step} data-state={state}><div className={s.line}>{line}</div></li>;
  const { detail } = result, doubts = detail.criteria.filter(item => item.outcome !== "pass");
  return <li className={s.step} id={result.scenarioId}><details><summary className={s.line}>{line}<span className={lab.row}>
      <span className={`${lab.status} ${tone(result.action)}`}>Veprimi: {ACTION[result.action]}</span><span className={`${lab.status} ${tone(result.conversation)}`}>Biseda: {CONVERSATION[result.conversation]}</span></span></summary>
    <div className={s.detail}>
      <p className={lab.muted}>Pritej: {effects(detail.expected)} · U ruajt: {effects(detail.stored)} · {usd(result.costUsd)}</p>
      {detail.reason && <p>{errorText(detail.reason)}</p>}
      {(detail.problems.length > 0 || doubts.length > 0) && <ul className={s.why}>
        {detail.problems.map(code => <li key={code}>{problemText(code, detail)}</li>)}
        {doubts.map(item => <li key={item.label}><strong>{item.label}</strong>{item.outcome === "fail" ? "" : " (i pasigurt)"}{item.evidence ? `: “${item.evidence}”` : ""}</li>)}</ul>}
      <Chat lines={detail.transcript} />
    </div></details></li>;
}

/** A test as it runs and when it ended: on its own page and in the window of a business. `stop` is the way to stop it there. */
export function TestProgress({ run, titles, results, live, stop }: { run: TestRun; titles: Record<string, string>; results: TestResult[]; live: LiveConversation[]; stop?: React.ReactNode }) {
  const score = good(run), total = run.scenarioIds.length, open = OPEN.includes(run.status);
  const left = run.scenarioIds.filter(scenario => !results.some(result => result.scenarioId === scenario));
  const spent = run.costUsd ?? results.reduce((sum, result) => sum + result.costUsd, 0);
  return <>
    <section className={panel}>
      <div className={lab.sectionHead}><h2 aria-live="polite">{run.cancelRequested && open ? "Po ndalet pas bisedave të nisura" : STATUS[run.status]}{run.status === "running" && `: ${score.done} nga ${total}`}</h2>
        {stop}</div>
      <div className={lab.track} role="progressbar" aria-label="Bisedat e kryera" aria-valuemin={0} aria-valuemax={total} aria-valuenow={score.done}><div className={`${lab.fill} ${run.status === "running" ? s.working : ""}`} style={{ width: `${Math.round((score.done + (run.status === "running" ? 0.4 : 0)) / total * 100)}%` }} /></div>
      {run.startedAt && <p className={lab.muted} style={{ margin: 0 }}><Elapsed from={run.startedAt} to={run.finishedAt} done={score.done} total={total} /></p>}
      {run.status === "queued" && <p className={lab.muted} style={{ margin: 0 }}>Testi niset vetë sapo ta marrë shërbimi i testimit, zakonisht brenda pak sekondash.</p>}
      {run.errorCode && <p>{errorText(run.errorCode)}</p>}
      <dl className={lab.kpis}>
        <div className={lab.kpi}><dt>Veprimi në rregull</dt><dd>{score.action} / {score.actionOf}</dd><small>Nga baza e të dhënave</small></div>
        <div className={lab.kpi}><dt>Biseda në rregull</dt><dd>{score.conversation} / {score.conversationOf}</dd><small>E gjykuar nga një model</small></div>
        <div className={lab.kpi}><dt>Biseda të kryera</dt><dd>{score.done} / {total}</dd></div>
        <div className={lab.kpi}><dt>Kosto</dt><dd>{usd(spent)}</dd><small>Kufiri {usd(run.maxCostUsd)}</small></div>
      </dl>
    </section>
    <section className={panel}><h2>Bisedat</h2><ol className={s.steps}>{run.scenarioIds.map(scenario => {
      const result = results.find(item => item.scenarioId === scenario), title = result?.detail.title ?? titles[scenario] ?? scenario;
      if (result) return <Step key={scenario} state={fine(result) ? "good" : "bad"} title={title} note={fine(result) ? "Në rregull" : "Hape për të parë bisedën dhe arsyen"} result={result} />;
      const now = live.find(item => item.scenarioId === scenario);
      if (now) return <Step key={scenario} state="running" title={title} note={WAITS[now.waitsFor]} live={now} />;
      if (run.status === "running" && !live.length && scenario === left[0]) return <Step key={scenario} state="running" title={title} note={results.length ? "Klienti po bisedon me agjentin…" : "Po përgatitet mjedisi dhe nis biseda…"} />;
      return <Step key={scenario} state={open ? "waiting" : "missed"} title={title} note={open ? "Në pritje" : "Nuk u krye"} />;
    })}</ol></section>
  </>;
}
