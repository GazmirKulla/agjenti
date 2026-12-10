"use client";

import { useEffect, useRef, useState } from "react";
import { BusinessAssistant } from "@/components/business-assistant/panel";
import { useMaterialDraft } from "@/components/business-assistant/materials";
import type { AssistantUIContext } from "@/lib/business-assistant/context";
import "@/components/dashboard/workspace-standard.css";

const SLUG = "lab-sintetike";
const now = () => new Date().toISOString();
type Message = Record<string, unknown> & { request_id: string; role: "user" | "assistant" };
const conversation = { id: "00000000-0000-4000-8000-00000000c0de", title: "Bisedë sintetike", title_generated: true, revision: 0, plan_revision: 0,
  updated_at: now(), pending_request: null, pending_since: null };
const messages: Message[] = [];
const view = () => ({ conversation: { ...conversation }, messages: messages.map((m, i) => ({ seq: i + 1, context: { page: "home", entryPoint: "home" }, created_at: now(), ...m })), before: null, plan: null });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let plans = 0;

/**
 * The lab's scripted server, answered in the browser: 1) a question with options, 2) an interrupted turn that only
 * read, 3) the answer when asked again. Synthetic text; nothing leaves the page.
 */
function stub(original: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("/api/")) return original(input, init);
    await new Promise(resolve => setTimeout(resolve, 350));
    const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : {};
    if (url.startsWith("/api/business-assistant/conversations")) {
      if (body.mode === "create") return json(view());
      if (url.includes("&id=")) return json(view());
      return json({ conversations: messages.length ? [conversation] : [], next: null });
    }
    if (url.startsWith("/api/business-assistant?")) {
      const requestId = body.requestId as string;
      // Same rule as the server (persistence.ts): an id whose stored reply is an interruption is refused.
      if (messages.some(m => m.request_id === requestId && m.kind === "interrupted"))
        return json({ error: "Kërkesa është ruajtur, por përgjigjja ende nuk është konfirmuar. Mos e dërgo sërish si veprim të ri." }, 409);
      const step = ++plans;
      messages.push({ request_id: requestId, role: "user", kind: "user", content: body.text });
      conversation.revision++;
      if (step === 1) {
        messages.push({ request_id: requestId, role: "assistant", kind: "assistant", content: "Për cilën periudhë t'i krahasoj porositë? (përgjigje sintetike)" });
        return json({ clarifying: true, message: messages.at(-1)!.content, choices: ["Këtë javë me javën e kaluar", "Këtë muaj me muajin e kaluar"], persistence: view() });
      }
      if (step === 2) {
        messages.push({ request_id: requestId, role: "assistant", kind: "interrupted", content: "Përgjigjja nuk u përfundua. Asgjë nuk u ndryshua; mund ta pyesësh përsëri.", outcome: { status: "read_failed" } });
        return json({ error: "Kërkesa nuk përfundoi." }, 500);
      }
      messages.push({ request_id: requestId, role: "assistant", kind: "assistant", content: "Këtë javë: 12 porosi, javën e kaluar: 9 (të dhëna sintetike)." });
      return json({ message: messages.at(-1)!.content, persistence: view() });
    }
    return json({ error: "Nuk ka të dhëna në lab." }, 404);
  };
}

const context: AssistantUIContext = { page: "home", entryPoint: "home" };

export function AssistantLab({ theme }: { theme: "light" | "dark" }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.resolved = theme;
    try { localStorage.clear(); } catch {}
    const original = window.fetch;
    window.fetch = stub(original.bind(window));
    setReady(true);
    return () => { window.fetch = original; };
  }, [theme]);
  const draft = useMaterialDraft();
  const sendRef = useRef<((prompt?: string) => void) | null>(null);
  const resetRef = useRef<(() => void) | null>(null);
  const resumeRef = useRef<((id: string) => void) | null>(null);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"text" | "audio">("text");
  const [width, setWidth] = useState(440);
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!ready) return null;
  return <div className="dashboard-shell assistant-page-open has-assistant-dock assistant-first-mobile assistant-workspace">
    <p role="note" style={{ margin: 8, fontSize: "var(--ui-text-xs)", color: "var(--ink-muted)" }}>Lab sintetik: asnjë kërkesë nuk del nga faqja.</p>
    <BusinessAssistant inline materialDraft={draft} userId="lab" userName="Pronar Sintetik" historyOpen={historyOpen}
      onHistoryClose={() => setHistoryOpen(false)} onHistoryOpen={() => setHistoryOpen(true)} resetRef={resetRef} resumeRef={resumeRef}
      external={false} sendRef={sendRef} slug={SLUG} agentName="Asistenti" businessName="Biznes sintetik" modules={["orders", "products", "services", "knowledge"]}
      open onOpen={() => undefined} onClose={() => undefined} text={text} setText={setText} mode={mode} setMode={setMode}
      context={context} panelWidth={width} setPanelWidth={setWidth} />
  </div>;
}
