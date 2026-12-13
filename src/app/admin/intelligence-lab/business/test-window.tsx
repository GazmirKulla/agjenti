"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError as isOldPage } from "next/navigation";
import { Modal, ModalFooter } from "@/components/modal/modal";
import { GROUP, GROUP_ORDER, OPEN, errorText, textsByPlace } from "./labels";
import { TestProgress } from "./progress";
import { SameAgent } from "./same-agent";
import { approveInWindow, openTestWindow, readTestInWindow, startInWindow, stopInWindow } from "./window-actions";
import type { WindowState } from "./window-state";
import lab from "../lab.module.css";
import s from "./progress.module.css";

/** A page opened before a new version was published calls actions the server no longer has: only a reload helps. */
const failed = (error: unknown): WindowState => ({ step: "error", code: isOldPage(error) ? "old_page" : "unavailable" });

/** Tests the agent of one business without leaving its page: the copy, the conversations, the progress and the result. */
export function TestBusiness({ business, name }: { business: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Testo agjentin</button>
    {open && <Modal size="lg" title={`Testo agjentin: ${name}`} subtitle="Klientë të sajuar, në një mjedis të ndarë. Asgjë reale nuk preket." onClose={() => setOpen(false)}><TestWindow business={business} /></Modal>}
  </>;
}

function TestWindow({ business }: { business: string }) {
  const [state, setState] = useState<WindowState | null>(null);
  const [busy, startBusy] = useTransition();
  const shown = useRef(true);
  const go = (step: () => Promise<WindowState>) => startBusy(async () => {
    const next = await step().catch(failed);
    if (shown.current) setState(next);
  });
  useEffect(() => {
    shown.current = true;
    openTestWindow(business).catch(failed).then(next => { if (shown.current) setState(next); });
    return () => { shown.current = false; };
  }, [business]);
  const running = state?.step === "test" && OPEN.includes(state.view.run.status) ? state.view.run.id : null;
  useEffect(() => {
    if (!running) return;
    // A failed reading is tried again: the test itself goes on without this window.
    const timer = setInterval(() => { if (document.visibilityState === "visible") readTestInWindow(running).then(next => { if (shown.current && next.step === "test") setState(now => now?.step === "test" && now.view.run.id === running ? next : now); }, error => { if (shown.current && isOldPage(error)) setState(failed(error)); }); }, 2000);
    return () => clearInterval(timer);
  }, [running]);

  if (!state) return <p className={lab.muted} role="status">Po lexohet konfigurimi i biznesit…</p>;
  if (state.step === "error") return <><div className={lab.notice} role="alert"><strong>{errorText(state.code)}</strong></div>
    <ModalFooter>{state.code === "old_page" ? <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Rifresko faqen</button>
      : <button type="button" className="btn" disabled={busy} onClick={() => go(() => openTestWindow(business))}>Provo përsëri</button>}</ModalFooter></>;
  if (state.step === "approve") return <>
    <p>Gjatë testit këto tekste i dërgohen modelit. Telefonat, emailet dhe adresat e internetit u zëvendësuan vetvetiu; shiko që të mos ketë emra personash.</p>
    {textsByPlace(state.texts).map(([place, items]) => <div key={place} className={lab.evidence}><strong>{place}</strong>{items!.map((item, i) => <p key={`${item.at}-${i}`} className={s.copied}>{item.text}</p>)}</div>)}
    <ModalFooter><button type="button" className="btn btn-primary" disabled={busy} onClick={() => go(() => approveInWindow(business, state.snapshot, state.hash))}>{busy ? "Po ruhet…" : "Mirato dhe vazhdo"}</button></ModalFooter></>;
  if (state.step === "choose") return <Choose state={state} busy={busy} start={(ids, limit) => go(() => startInWindow(business, ids, limit))} last={() => go(() => readTestInWindow(state.last!))} />;
  const { run } = state.view;
  return <div className={s.window}>
    <TestProgress {...state.view} />
    <ModalFooter>{running
      ? <><small className={lab.muted}>Mund ta mbyllësh dritaren; testi vazhdon.</small>{!run.cancelRequested && <button type="button" className="btn" disabled={busy} onClick={() => go(() => stopInWindow(run.id))}>{busy ? "Po ndalet…" : "Ndalo testin"}</button>}</>
      : <button type="button" className="btn btn-primary" disabled={busy} onClick={() => go(() => openTestWindow(business))}>{busy ? "Po lexohet…" : "Testo sërish"}</button>}</ModalFooter>
  </div>;
}

function Choose({ state, busy, start, last }: { state: Extract<WindowState, { step: "choose" }>; busy: boolean; start: (ids: string[], limit: number) => void; last: () => void }) {
  const [chosen, setChosen] = useState(() => new Set(state.scenarios.map(item => item.id))), [limit, setLimit] = useState(String(state.own));
  if (!state.scenarios.length) return <p className={lab.muted}>Nga ky konfigurim nuk del asnjë bisedë: biznesi nuk ka produkt të shitshëm, shërbim ose njohuri aktive.</p>;
  const all = chosen.size === state.scenarios.length;
  return <>
    <div className={lab.sectionHead}><p className={lab.muted} style={{ margin: 0 }}>Zgjidh bisedat. Dalin nga të dhënat e biznesit.</p>
      <button type="button" className="btn btn-ghost" onClick={() => setChosen(new Set(all ? [] : state.scenarios.map(item => item.id)))}>{all ? "Hiq të gjitha" : "Zgjidh të gjitha"}</button></div>
    {GROUP_ORDER.map(group => ({ group, items: state.scenarios.filter(item => item.group === group) })).filter(({ items }) => items.length).map(({ group, items }) => { const whole = items.every(item => chosen.has(item.id)); return <section key={group}>
    <h3 className={s.group}><label><input type="checkbox" checked={whole} onChange={() => setChosen(now => { const next = new Set(now); for (const { id } of items) if (whole) next.delete(id); else next.add(id); return next; })} />{GROUP[group]}</label><small>{items.filter(item => chosen.has(item.id)).length} / {items.length}</small></h3>
    <ul className={s.steps}>{items.map(item => <li key={item.id} className={s.step}><label className={s.line} style={{ cursor: "pointer" }}>
      <input type="checkbox" checked={chosen.has(item.id)} onChange={() => setChosen(now => { const next = new Set(now); if (!next.delete(item.id)) next.add(item.id); return next; })} /><span className={s.title}>{item.title}<small>{item.about}</small></span></label></li>)}</ul></section>; })}
    <SameAgent same={state.same} />
    <label className="form-label">Kufiri i kostos (USD)<input className="field" type="number" min="0.1" max="5" step="0.1" value={limit} onChange={event => setLimit(event.target.value)} /></label>
    <p className={lab.muted}>Deri në {state.own} USD për test dhe {state.daily} USD në ditë niset menjëherë. Mbi këto e miraton një administrator tjetër.</p>
    <ModalFooter>{state.last && <button type="button" className="btn btn-ghost" disabled={busy} onClick={last}>Shiko testin e fundit</button>}
      <button type="button" className="btn btn-primary" disabled={busy || !chosen.size} onClick={() => start([...chosen], Number(limit))}>{busy ? "Po niset…" : `Nise testin (${chosen.size})`}</button></ModalFooter>
  </>;
}
