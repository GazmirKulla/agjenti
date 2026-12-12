"use client";

import { useCallback, useMemo, useReducer } from "react";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { InteractionProvider, ViewReporter, type InteractionAdapter, type ViewReport } from "@/components/business-assistant/interaction-adapter";
import { nextActiveView, withActiveView } from "@/components/business-assistant/active-view";
import { changeKey } from "@/lib/business-assistant/interaction-change";
import type { Dataset } from "@/lib/presentation/protocol";
import type { DataBlock } from "@/lib/business-assistant/blocks";
import type { Surface } from "@/lib/presentation/protocol";
import type { SurfaceIssue } from "@/lib/presentation/validate";
import { formatNumber } from "@/lib/presentation/format";
import { PresentationSurface } from "@/components/business-assistant/presentation-surface";
import "@/components/dashboard/workspace-standard.css";
import { ActionProvider } from "@/components/business-assistant/action-adapter";
import { labActions } from "./lab-actions-adapter";
import type { ActionScript } from "./lab-actions";
import "./lab.css";

export type LabCase = { key: string; title: string; note: string; bytes: number } & ({ surface: Surface; text: string } | { surface?: undefined; issues: SurfaceIssue[] });
export type LabReplyCase = { key: string; title: string; question: string; note: string; message: string; blocks: unknown[]; outcome: string; failFirst?: boolean;
  /** Show the stored text (history and copy) under the reply. */ stored?: boolean };

/** SINTETIKE: answers the lab's controls from precomputed datasets, after a short wait; one case fails once on purpose. */
function syntheticAdapter(answers: Record<string, Record<string, Dataset[]>>, failFirst: boolean): InteractionAdapter {
  let failed = false;
  return (_slug, read, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (failFirst && !failed) { failed = true; return reject(new Error("Leximi sintetik dështoi me qëllim.")); }
      resolve({ status: "read", datasets: answers[read.dataset]?.[changeKey(read.change)] ?? [] });
    }, 700);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
  });
}

function ReplyCase({ r, answers }: { r: LabReplyCase; answers?: Record<string, Record<string, Dataset[]>> }) {
  const adapter = useMemo(() => answers ? syntheticAdapter(answers, Boolean(r.failFirst)) : undefined, [answers, r.failFirst]);
  // What the next message would carry after a change, through the panel's own rules (active-view.ts); the signature
  // stays in the browser's copy and is checked by the server, so only the arguments are shown here.
  const [active, dispatch] = useReducer(nextActiveView, null);
  const report = useCallback<ViewReport>(event => dispatch(event.type === "applied" ? { ...event, scope: "lab" } : event), []);
  const next = withActiveView({ page: "home", entryPoint: "home" }, active, "lab").activeView;
  const body = <div className="presentation-lab-conversation">
    <p className="presentation-lab-question">{r.question}</p>
    <div className="presentation-lab-message assistant-message assistant-message-assistant">
      <AssistantMessageBody content={r.message} blocks={r.blocks} slug="lab" />
    </div>
    {answers && <p className="presentation-lab-fact" role="status" data-active-view={next ? "set" : "none"}>{next
      ? <>Pyetja e radhës mbart pamjen e ndryshuar: <code>{JSON.stringify("query" in next ? { dataset: next.dataset, args: next.query.args, change: next.change } : { dataset: next.dataset, inputs: next.inputs })}</code> (serveri e verifikon dhe rilexon vlerat).</>
      : "Pyetja e radhës nuk mbart asnjë pamje të ndryshuar."}</p>}
    {(answers || r.stored) && <details className="presentation-lab-stored"><summary>Përgjigjja e ruajtur (historiku dhe kopjimi)</summary><pre>{r.message}</pre></details>}
  </div>;
  return <article className="presentation-lab-case" id={r.key}>
    <header><h2>{r.title}</h2><p>{r.note}</p><small>{r.key} · {r.outcome}</small></header>
    {adapter ? <ViewReporter report={report}><InteractionProvider slug="lab" adapter={adapter}>{body}</InteractionProvider></ViewReporter> : body}
  </article>;
}
/** Phase 4b: a reply whose actions answer from the lab's mock adapter (SINTETIK), live or read back from history. */
function ActionReplyCase({ r }: { r: LabActionCase }) {
  const adapter = useMemo(() => labActions(r.script, r.calculations), [r.script, r.calculations]);
  // What the next message would carry after the calculator changed, through the panel's own rules (active-view.ts).
  const [active, dispatch] = useReducer(nextActiveView, null);
  const report = useCallback<ViewReport>(event => dispatch(event.type === "applied" ? { ...event, scope: "lab" } : event), []);
  const next = withActiveView({ page: "home", entryPoint: "home" }, active, "lab").activeView;
  return <article className="presentation-lab-case" id={r.key}>
    <header><h2>{r.title}</h2><p>{r.note}</p><small>{r.key} · {r.outcome} · {r.script.live ? "përgjigje aktive" : "nga historiku"}</small></header>
    <div className="presentation-lab-conversation">
      <p className="presentation-lab-question">{r.question}</p>
      <div className="presentation-lab-message assistant-message assistant-message-assistant">
        <ViewReporter report={report}><ActionProvider slug="lab" adapter={adapter} live={r.script.live}>
          <AssistantMessageBody content={r.message} blocks={r.blocks} slug="lab" /></ActionProvider></ViewReporter>
      </div>
      {Object.keys(r.calculations).length > 0 && <p className="presentation-lab-fact" role="status" data-active-view={next ? "set" : "none"}>{next && "inputs" in next
        ? <>Mesazhi i radhës mbart llogaritjen e ndryshuar: <code>{JSON.stringify({ dataset: next.dataset, inputs: next.inputs })}</code> (serveri verifikon nënshkrimin dhe e rillogarit).</>
        : "Mesazhi i radhës nuk mbart asnjë llogaritje të ndryshuar."}</p>}
      <details className="presentation-lab-stored"><summary>Përgjigjja e ruajtur (historiku dhe kopjimi)</summary><pre>{r.message}</pre></details>
    </div>
  </article>;
}
type LabActionCase = LabReplyCase & { script: ActionScript; calculations: Record<string, Record<string, unknown>> };
type Attack = { key: string; tries: string; refused: boolean; codes: string[] };

function Case({ item }: { item: LabCase }) {
  return <article className="presentation-lab-case" id={item.key}>
    <header><h2>{item.title}</h2><p>{item.note}</p><small>{item.key} · {formatNumber(item.bytes)} bajt JSON</small></header>
    <div className="presentation-lab-message">
      {item.surface ? <PresentationSurface surface={item.surface} />
        : <p role="alert">Sipërfaqja u refuzua: {item.issues.map(i => i.code).join(", ")}</p>}
    </div>
    {item.surface && <details><summary>Forma tekst (historiku, kopjimi, modeli)</summary><pre>{item.text}</pre></details>}
  </article>;
}

/** The isolated lab: synthetic surfaces through the Assistant's renderer, with the checks that guard them. */
export function PresentationLab({ only, actions, rich, replies, interactiveReplies, answers, answerSchemaBytes, assistant, scenarios, composed, compatibility, attacks, escape, contract }: {
  /** Show one case alone (?case=key), for screenshots. */
  only: string | null; actions: LabActionCase[]; rich: LabReplyCase[]; replies: LabReplyCase[]; interactiveReplies: LabReplyCase[]; answers: Record<string, Record<string, Dataset[]>>; answerSchemaBytes: number; assistant: { message: string; blocks: unknown[] } | null; scenarios: LabCase[]; composed: LabCase; escape: LabCase; attacks: Attack[];
  compatibility: { v1: DataBlock[]; upcast: LabCase | null; readsSurfaces: boolean };
  contract: { schemaBytes: number; literalRejected: boolean };
}) {
  const show = (key: string) => !only || only === key;
  return <div className="dashboard-shell"><main className="dashboard-content presentation-lab">
    <p className="presentation-lab-banner" role="note"><strong>SINTETIKE.</strong> Prototip i izoluar i prezantimit (vetëm në zhvillim). Të dhënat janë të shpikura; asnjë biznes, model apo shkrim në databazë.</p>
    {!only && <h1>Presentation lab</h1>}
    {!only && <nav aria-label="Rastet">{[...scenarios, composed].map(s => <a key={s.key} href={`#${s.key}`}>{s.title}</a>)}<a href="#assistant">Në Asistent</a><a href="#compat">Përputhshmëria v1</a><a href="#checks">Kontrollet</a></nav>}
    {!only && <h2 className="presentation-lab-part">Llogaritje dhe formularë (Phase 4b)</h2>}
    {!only && <p className="presentation-lab-fact">Llogaritësit dhe formularët përmes composedSurface, formatOwnerReply dhe AssistantMessageBody. Përgatitja, konfirmimi dhe llogaritësit këtu janë një përshtatës SINTETIK: asgjë nuk përgatitet, ruhet apo zbatohet. Dialogu është ConfirmationDialog i Asistentit.</p>}
    {actions.filter(r => show(r.key)).map(r => <ActionReplyCase key={r.key} r={r} />)}
    {!only && <h2 className="presentation-lab-part">Komponentë të pasur (Phase 4a)</h2>}
    {!only && <p className="presentation-lab-fact">Kartat e entiteteve, koleksionet, unaza, lista e kontrollit, progresi dhe diagramet, nga të dhëna sintetike përmes composedSurface, formatOwnerReply dhe AssistantMessageBody. Blloqet lexohen pas një qarkullimi JSON, si pas ringarkimit të historikut; teksti i ruajtur është ai që kopjohet.</p>}
    {rich.filter(r => show(r.key)).map(r => <ReplyCase key={r.key} r={r} />)}
    {!only && <h2 className="presentation-lab-part">Përgjigje të kompozuara (Phase 2)</h2>}
    {!only && <p className="presentation-lab-fact">Të njëjtat të dhëna sintetike, të paraqitura në mënyra të ndryshme. Çdo rast është dalje në formën e kontratës së përgjigjes (e shkruar me dorë, asnjë model), e kontrolluar nga composedSurface dhe e shfaqur nga AssistantMessageBody. Skema e kontratës për këtë ofertë: {formatNumber(answerSchemaBytes)} bajt.</p>}
    {replies.filter(r => show(r.key)).map(r => <ReplyCase key={r.key} r={r} />)}
    {!only && <h2 className="presentation-lab-part">Ndërveprime (Phase 3)</h2>}
    {!only && <p className="presentation-lab-fact">Kontrollet lokale punojnë vetëm mbi të dhënat e lexuara. Kontrollet “nga serveri” këtu përgjigjen nga një përshtatës SINTETIK (pa route, pa databazë, pa model); në Asistent i përgjigjet route-i vetëm-lexim me pyetjen e nënshkruar.</p>}
    {interactiveReplies.filter(r => show(r.key)).map(r => <ReplyCase key={r.key} r={r} answers={answers} />)}
    {show("assistant") && <article className="presentation-lab-case" id="assistant">
      <header><h2>Në Asistent: raporti i porosive</h2><p>Përgjigjja e grafikut të porosive kur çelësi “Raporti i përbërë” është ndezur për biznesin: e ndërtuar nga orderReportSurface, ruajtur me blockReply dhe shfaqur nga AssistantMessageBody, si në panel.</p></header>
      <div className="presentation-lab-message assistant-message assistant-message-assistant">
        {assistant ? <AssistantMessageBody content={assistant.message} blocks={assistant.blocks} slug="lab" /> : <p role="alert">Sipërfaqja u refuzua.</p>}
      </div>
    </article>}
    {scenarios.filter(s => show(s.key)).map(s => <Case key={s.key} item={s} />)}
    {show("contract") && <Case item={composed} />}
    {show("contract") && <p className="presentation-lab-fact">Kontrata strikte për këtë ofertë: {formatNumber(contract.schemaBytes)} bajt skemë JSON. Një numër i shkruar në vend të lidhjes: {contract.literalRejected ? "refuzohet nga kontrata" : "PRANOHET (defekt)"}.</p>}

    {show("compat") && <article className="presentation-lab-case" id="compat">
      <header><h2>Përputhshmëria me blloqet ekzistuese</h2>
        <p>Sipër: blloqet v1 me renderuesin e sotëm (AssistantMessageBody). Poshtë: të njëjtat blloqe të lexuara si sipërfaqe v2.</p>
        <small>Lexuesi i blloqeve pranon një sipërfaqe të vlefshme dhe lë jashtë një të refuzuar (mesazhi mban tekstin): {compatibility.readsSurfaces ? "po" : "JO (defekt)"}</small></header>
      <div className="presentation-lab-message assistant-message assistant-message-assistant">
        <AssistantMessageBody content="Ja përmbledhja e sotme." blocks={compatibility.v1} slug="lab" />
      </div>
    </article>}
    {compatibility.upcast && show("compat") && <Case item={compatibility.upcast} />}

    {show("checks") && <article className="presentation-lab-case" id="checks">
      <header><h2>Kontrollet e sigurisë</h2><p>Çdo rast duhet të refuzohet i tëri; mesazhi mban tekstin e vet.</p></header>
      <table className="presentation-lab-table">
        <thead><tr><th scope="col">Rasti</th><th scope="col">Çfarë provon</th><th scope="col">Rezultati</th><th scope="col">Kodet</th></tr></thead>
        <tbody>{attacks.map(a => <tr key={a.key}><td>{a.key}</td><td>{a.tries}</td>
          <td data-ok={a.refused}>{a.refused ? "Refuzuar" : "PRANUAR (defekt)"}</td><td><code>{a.codes.join("; ")}</code></td></tr>)}</tbody>
      </table>
    </article>}
    {show("checks") && <Case item={escape} />}
  </main></div>;
}
