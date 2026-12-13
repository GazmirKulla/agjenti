"use client";
import { useEffect, useRef, useState } from "react";
import type { LiveConversation, TestResult } from "@/lib/agent-testing/store";
import type { Group } from "@/lib/agent-testing/scenarios";
import { ACTION, CONVERSATION, GROUP, GROUP_ORDER, errorText, problemText, usd } from "./labels";
import lab from "../lab.module.css";
import s from "./progress.module.css";

type State = "good" | "bad" | "staff" | "running" | "waiting" | "missed";
export type Entry = { id: string; title: string; group: Group; state: State; note: string; result?: TestResult; live?: LiveConversation };

const MARK: Partial<Record<State, string>> = { good: "✓", bad: "!", staff: "⏸" };
const tone = (outcome: string) => outcome === "passed" ? lab.pass : outcome === "failed" ? lab.fail : lab.none;
const effects = (value: { orders: number; bookings: number; total: string | null }) => [value.orders ? `${value.orders} porosi` : "", value.bookings ? `${value.bookings} rezervim` : "", value.orders && value.total ? value.total : ""].filter(Boolean).join(", ") || "asgjë";
const SILENT: Record<string, string> = { owner: "Pa përgjigje: agjenti pret stafin", staff: "Pa përgjigje: biseda i ka kaluar stafit", failed: "Pa përgjigje: agjenti nuk ia doli", uncertain: "Nuk dihet nëse përgjigjja arriti" };

/** The conversations of a test: on the left by kind, on the right the one that is read. */
export function Conversations({ entries }: { entries: Entry[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  // Until a person picks one: the first that takes place now, then the first that needs reading.
  const shown = entries.find(item => item.id === picked) ?? entries.find(item => item.live?.transcript.length) ?? entries.find(item => item.state === "bad") ?? entries.find(item => item.state === "staff") ?? entries.find(item => item.result) ?? entries[0];
  return <div className={s.frame}><div className={s.split} data-reading={picked ? "true" : undefined}>
    <nav className={s.list} aria-label="Bisedat e testit">{GROUP_ORDER.map(group => {
      const items = entries.filter(item => item.group === group), ended = items.filter(item => item.result);
      return items.length > 0 && <section key={group}><h3 className={s.group}>{GROUP[group]}<small>{ended.length ? `${ended.filter(item => item.state === "good").length} / ${items.length}` : items.length}</small></h3>
        <ul>{items.map(item => <li key={item.id}><button type="button" className={s.item} aria-current={item.id === shown?.id || undefined} onClick={() => setPicked(item.id)}>
          <span className={s.mark} data-state={item.state} aria-hidden="true">{MARK[item.state]}</span><span className={s.title}>{item.title}<small>{item.note}</small></span></button></li>)}</ul></section>;
    })}</nav>
    {shown && <Reading key={shown.id} entry={shown} back={() => setPicked(null)} />}
  </div></div>;
}

function Reading({ entry: { title, note, result, live }, back }: { entry: Entry; back: () => void }) {
  const lines = result?.detail.transcript ?? live?.transcript ?? [], count = result ? 0 : lines.length;
  const pane = useRef<HTMLElement>(null), follow = useRef(true);
  // A conversation that takes place is followed to its last message, unless the reader went up.
  useEffect(() => { if (count && follow.current && pane.current) pane.current.scrollTop = pane.current.scrollHeight; }, [count]);
  const detail = result?.detail, doubts = detail?.criteria.filter(item => item.outcome !== "pass") ?? [];
  const silent = new Map(detail?.unanswered?.map(item => [item.at, item]));
  return <section ref={pane} className={s.reading} tabIndex={0} aria-label={title} onScroll={event => { const at = event.currentTarget; follow.current = at.scrollHeight - at.scrollTop - at.clientHeight < 60; }}>
    <button type="button" className={`btn btn-ghost ${s.back}`} onClick={back}>← Bisedat</button>
    <header className={s.head}><h3>{title}</h3>{result ? <div className={lab.row}>
      <span className={`${lab.status} ${tone(result.action)}`}>Veprimi: {result.action === "not_judged" && silent.size ? "pret stafin" : ACTION[result.action]}</span><span className={`${lab.status} ${tone(result.conversation)}`}>Biseda: {CONVERSATION[result.conversation]}</span></div>
      : <small>{note}</small>}</header>
    {result && detail && <>
      <p className={lab.muted} style={{ margin: 0 }}>Pritej: {effects(detail.expected)} · U ruajt: {effects(detail.stored)} · {usd(result.costUsd)}</p>
      {detail.reason && <p>{errorText(detail.reason)}</p>}
      {[...silent.values()].some(item => item.cause === "owner") && <div className={lab.notice}><strong>Agjenti pret stafin</strong><small>Nuk e kishte këtë informacion dhe, sipas cilësimit të biznesit, ia la pyetjen stafit:</small>
        <ul className={s.left}>{[...new Set([...silent.values()].flatMap(item => item.question ?? []))].map(question => <li key={question}>{question}</li>)}</ul></div>}
      {(detail.problems.length > 0 || doubts.length > 0) && <ul className={s.why}>
        {detail.problems.map(code => <li key={code}>{problemText(code, detail)}</li>)}
        {doubts.map(item => <li key={item.label}><strong>{item.label}</strong>{item.outcome === "fail" ? "" : " (i pasigurt)"}{item.evidence ? `: “${item.evidence}”` : ""}</li>)}</ul>}
    </>}
    {lines.length ? <div className={s.chat}>{lines.map((line, i) => <div key={i} className={line.from === "customer" ? s.customer : s.agent}><span>{line.from === "customer" ? "Klienti" : "Agjenti"}</span>{line.text}
      {silent.has(i) && <small className={s.silent}>{SILENT[silent.get(i)!.cause] ?? "Pa përgjigje"}</small>}</div>)}</div> : <p className={lab.muted}>Biseda shfaqet këtu sapo të nisë.</p>}
    {live && !result && lines.length > 0 && <p className={lab.muted} role="status">{note}</p>}
  </section>;
}
