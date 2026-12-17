"use client";

import { useEffect, useRef, useState } from "react";
import { readAnswer } from "@/components/business-assistant/stream-reader";
import { WaitingBubble, type ProvisionalUnit } from "@/components/business-assistant/waiting-bubble";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { useStreamedSections } from "@/components/business-assistant/streamed-sections";
import { readStoredSurface } from "@/lib/presentation/validate";
import { useDashboardTranslator } from "@/components/dashboard/language";
import "@/components/dashboard/workspace-standard.css";
import "../presentation/lab.css";

type End = "done" | "error" | "interrupted";
/** Synthetic timing, browser only: when the lab handed a data event to the response stream and when its card was painted
 * (MutationObserver + the next animation frame). Never server-to-browser transport timing. */
type Timing = { unit: string; enqueuedMs: number; paintedMs?: number };
declare global { interface Window { __labTiming?: Timing[]; __labState?: string } }

/**
 * SINTETIKE: replays server-made frames through the panel's real stream reader, one data event every `pace` ms, into the
 * panel's waiting bubble and renderer; then, as the panel does at each end, clears the provisional cards and shows the
 * stored reply (done), or nothing new (error, interrupted). `?pace=` (ms) and `?hold=1` (stay waiting) are for manual
 * checks. The stream is built in this tab: no request leaves it.
 */
export function ProgressiveLab({ frames, end, skipped, message, blocks, dispositions }: {
  frames: string; end: End; skipped: string[]; message: string; blocks: unknown[]; dispositions: Record<string, string>;
}) {
  const t = useDashboardTranslator();
  const [provisional, setProvisional] = useState<ProvisionalUnit[]>([]);
  const [state, setState] = useState<"waiting" | End>("waiting");
  // As the panel: what the waiting bubble showed opens the reply's closed section that holds it (this session only).
  // view: "session" is the reply right after it streamed; "reload" is the same stored reply as history or a reload
  // shows it (no session state). mount: a remount, as a history refresh does.
  const streamed = useStreamedSections();
  const [view, setView] = useState<"session" | "reload">("session");
  const [mount, setMount] = useState(0);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const pace = Math.max(0, Number(params.get("pace") ?? 600)), hold = params.get("hold") === "1";
    // One record per page, first arrival per unit: a development remount (StrictMode runs the effect twice) never
    // replaces or doubles it.
    const timing: Timing[] = window.__labTiming ??= [];
    let live = true;
    const events = frames.split(/(?<=\n\n)/);
    const body = new ReadableStream<Uint8Array>({ async start(controller) {
      for (const event of events) {
        const terminal = event.startsWith("event: error") || event.startsWith("event: done");
        if (terminal && hold) return;
        const unit = event.startsWith("event: data") ? /"unit":"([^"]+)"/.exec(event)?.[1] ?? "" : null;
        if (unit !== null && live && !timing.some(t => t.unit === unit)) timing.push({ unit, enqueuedMs: performance.now() });
        controller.enqueue(new TextEncoder().encode(event));
        if (event.startsWith("event: data")) await new Promise(r => setTimeout(r, pace));
      }
      controller.close();
    } });
    // Paint time of each card, in arrival order.
    const observer = new MutationObserver(() => {
      const shown = log.current?.querySelectorAll(".chat-provisional .presentation-surface").length ?? 0;
      const at = performance.now();
      requestAnimationFrame(() => { for (let i = 0; i < Math.min(shown, timing.length); i++) timing[i].paintedMs ??= at; });
    });
    if (log.current) observer.observe(log.current, { subtree: true, childList: true });
    void readAnswer(new Response(body, { headers: { "Content-Type": "text/event-stream" } }), () => {}, (unit, raw) => {
      const read = readStoredSurface(raw);
      if (live && read.ok) streamed.saw(read.surface);
      if (live && read.ok) setProvisional(current => current.some(p => p.unit === unit) || current.length >= 8 ? current : [...current, { unit, surface: read.surface }]);
    }).then(answer => {
      if (!live) return;
      // The panel clears the provisional cards at every end; only a done answer shows a reply (from the stored rows).
      setProvisional([]);
      const ended: End = answer.kind === "done" ? "done" : answer.kind === "error" ? "error" : "interrupted";
      streamed.settle(ended === "done" ? "lab" : undefined);
      setState(ended); window.__labState = ended;
    });
    return () => { live = false; observer.disconnect(); };
  }, [frames]); // eslint-disable-line react-hooks/exhaustive-deps -- the stream runs once per page; streamed is stable
  return <main className="presentation-lab progressive-lab">
    <p className="presentation-lab-banner">SINTETIKE · laborator i izoluar: asnjë model, asnjë lidhje, asnjë shkrim. Pritet: {end}.</p>
    <div ref={log} className="assistant-conversation" role="log" aria-label="Biseda sintetike" data-state={state}>
      <div className="assistant-message assistant-message-user"><p>Ku është porosia dhe çfarë kam për të ndjekur?</p></div>
      {state === "waiting" && <WaitingBubble step="Po lexoj të dhënat" provisional={provisional} slug="lab" t={t} />}
      {state === "done" && <div className="assistant-message assistant-message-assistant" data-view={view}>
        <AssistantMessageBody key={`${view}-${mount}`} content={message} blocks={blocks} slug="lab" streamed={view === "session" ? streamed.forReply("lab") : undefined} />
      </div>}
      {(state === "error" || state === "interrupted") && <p className="presentation-lab-banner" data-testid="ended">SINTETIKE · {state === "error" ? "Gabim përfundimtar" : "Rrjedha u ndërpre"}: asnjë të dhënë e përkohshme nuk mbetet.</p>}
    </div>
    {state === "done" && <p className="presentation-lab-banner">
      <button type="button" className="btn" data-testid="as-reload" onClick={() => setView("reload")}>Si pas rifreskimit</button>{" "}
      <button type="button" className="btn" data-testid="remount" onClick={() => setMount(n => n + 1)}>Rimonto</button></p>}
    <details><summary>Teksti i ruajtur, disponimet, të refuzuarat</summary>
      <pre data-testid="stored-text">{message}</pre><pre data-testid="dispositions">{JSON.stringify(dispositions, null, 1)}</pre>
      <pre data-testid="skipped">{JSON.stringify(skipped)}</pre></details>
  </main>;
}
