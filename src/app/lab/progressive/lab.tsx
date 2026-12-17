"use client";

import { useEffect, useState } from "react";
import { readAnswer } from "@/components/business-assistant/stream-reader";
import { WaitingBubble, type ProvisionalUnit } from "@/components/business-assistant/waiting-bubble";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { readStoredSurface } from "@/lib/presentation/validate";
import { useDashboardTranslator } from "@/components/dashboard/language";
import "@/components/dashboard/workspace-standard.css";
import "../presentation/lab.css";

/** SINTETIKE: replays the H1 frames through the panel's real stream reader, one unit every `pace` ms, then shows the
 * stored reply. `?pace=` (ms) and `?hold=1` (stay in the waiting state) are for manual checks. */
export function ProgressiveLab({ frames, message, blocks, dispositions }: { frames: string; message: string; blocks: unknown[]; dispositions: Record<string, string> }) {
  const t = useDashboardTranslator();
  const [provisional, setProvisional] = useState<ProvisionalUnit[]>([]);
  const [state, setState] = useState<"waiting" | "final">("waiting");
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const pace = Math.max(0, Number(params.get("pace") ?? 600)), hold = params.get("hold") === "1";
    const events = frames.split(/(?<=\n\n)/);
    const body = new ReadableStream<Uint8Array>({ async start(controller) {
      for (const event of events) {
        if (event.startsWith("event: error") && hold) return;
        if (event.startsWith("event: error")) break;
        controller.enqueue(new TextEncoder().encode(event));
        if (event.startsWith("event: data")) await new Promise(r => setTimeout(r, pace));
      }
      controller.close();
    } });
    let live = true;
    void readAnswer(new Response(body, { headers: { "Content-Type": "text/event-stream" } }), () => {}, (unit, raw) => {
      const read = readStoredSurface(raw);
      if (live && read.ok) setProvisional(current => current.some(p => p.unit === unit) || current.length >= 8 ? current : [...current, { unit, surface: read.surface }]);
    }).then(() => { if (live) setState("final"); });
    return () => { live = false; };
  }, [frames]);
  return <main className="presentation-lab progressive-lab">
    <p className="presentation-lab-banner">SINTETIKE · laborator i izoluar: asnjë model, asnjë lidhje, asnjë shkrim.</p>
    <div className="assistant-conversation" role="log" aria-label="Biseda sintetike" data-state={state}>
      <div className="assistant-message assistant-message-user"><p>Si shkuan porositë këtë muaj?</p></div>
      {state === "waiting" && <WaitingBubble step="Po lexoj të dhënat" provisional={provisional} slug="lab" t={t} />}
      {state === "final" && <div className="assistant-message assistant-message-assistant">
        <AssistantMessageBody content={message} blocks={blocks} slug="lab" />
      </div>}
    </div>
    {state === "final" && <details><summary>Teksti i ruajtur (historia, kopjimi) dhe disponimet</summary>
      <pre data-testid="stored-text">{message}</pre><pre data-testid="dispositions">{JSON.stringify(dispositions, null, 1)}</pre></details>}
  </main>;
}
