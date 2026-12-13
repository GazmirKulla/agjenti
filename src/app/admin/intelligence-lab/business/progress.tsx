import type { Group } from "@/lib/agent-testing/scenarios";
import type { LiveConversation, Sameness, TestResult, TestRun } from "@/lib/agent-testing/store";
import { Elapsed } from "./client";
import type { Entry } from "./conversations";
import { SameAgent } from "./same-agent";
import { TestData } from "./test-data";
import { OPEN, STATUS, errorText, good, usd } from "./labels";
import lab from "../lab.module.css";
import s from "./progress.module.css";

const panel = `panel section-pad ${lab.card}`; // As in ../visuals, which also holds server code.

const WAITS = { customer: "Klienti po shkruan…", agent: "Agjenti po përgatit përgjigjen…", judge: "Biseda mbaroi; po lexohet nga vlerësuesi…" };
/** What became of a conversation. One that stopped because the agent waits for the staff is not a mistake of the agent. */
function ended(result: TestResult): Pick<Entry, "state" | "note"> {
  const left = result.detail.unanswered?.filter(item => item.cause === "owner").length ?? 0;
  if (result.action === "failed" || result.conversation === "failed") return { state: "bad", note: "Me problem" };
  if (left) return { state: "staff", note: result.action === "not_judged" ? "Ndaloi: pret stafin" : left === 1 ? "Një pyetje pret stafin" : `${left} pyetje presin stafin` };
  return result.action === "passed" && result.conversation === "passed" ? { state: "good", note: "Në rregull" } : { state: "bad", note: "Lexoje vetë" };
}

/** A test as it runs and when it ended: on its own page and in the window of a business. `stop` is the way to stop it there. */
export function TestProgress({ run, titles, groups, results, live, same, stop }: { run: TestRun; titles: Record<string, string>; groups: Record<string, Group>; results: TestResult[]; live: LiveConversation[]; same: Sameness; stop?: React.ReactNode }) {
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
      <SameAgent same={same} />
    </section>
    <section className={panel}><h2>{run.business} · Test mode</h2><TestData open={open} entries={run.scenarioIds.map((id): Entry => {
      const result = results.find(item => item.scenarioId === id), now = live.find(item => item.scenarioId === id);
      const entry = { id, title: result?.detail.title ?? titles[id] ?? id, group: groups[id] ?? "information" }; // Conversations that no longer exist asked one question each.
      if (result) return { ...entry, ...ended(result), result };
      if (now) return { ...entry, state: "running", note: WAITS[now.waitsFor], live: now };
      if (run.status === "running" && !live.length && id === left[0]) return { ...entry, state: "running", note: "Po përgatitet mjedisi…" };
      return { ...entry, state: open ? "waiting" : "missed", note: open ? "Në pritje" : "Nuk u krye" };
    })} /></section>
  </>;
}
