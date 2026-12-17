"use client";
import { BookingElicitation } from "./booking-elicitation";
import type { BookingSelection } from "@/lib/calendar/model";
import "./workspace-layout.css";
import "./mobile.css";
import "./assistant-workspace.css";
import "./assistant-page.css";
import { businessGoals } from "./presentation";
import { AgentEffectObservation, AgentInstructionNotice } from "./agent-configuration";
import { AssistantFollowUps } from "./attention";
import { ConfirmationDialog } from "./confirmation-dialog";
import { useDashboardLanguage, useDashboardTranslator } from "@/components/dashboard/language";
import { canStream, postAnswer, progressLabel, settle, type OnData, type Progress } from "./stream-reader";
import { WaitingBubble, type ProvisionalUnit } from "./waiting-bubble";
import { readStoredSurface } from "@/lib/presentation/validate";
import { AssistantHistory, type ChatMessage, useAssistantHistory } from "./history";
import { hasRecoverableWork, type ConversationView } from "@/lib/business-assistant/persistence-model";
import { PersonalAssistantAvatar, PersonalAssistantWidget } from "./personal-assistant";
import { createPortal } from "react-dom";
import { ProductCsvImport } from "@/components/dashboard/product-csv-import";
import type { ImportSource } from "@/lib/products/import-model";
import { ActionPlanReview } from "./action-plan";
import { refreshPlanCapability, type ActionPlan } from "@/lib/business-assistant/action-plan";
import {
  contextLabel,
  type AssistantUIContext,
} from "@/lib/business-assistant/context";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AssistantMessageBody } from "./message-blocks";
import { ActionProvider, prepareOperation, registryCalculate, type ActionAdapter, type ConfirmResult } from "./action-adapter";
import { ViewReporter, type ViewReport } from "./interaction-adapter";
import { nextActiveView, withActiveView } from "./active-view";
import { parseBlocks, type MessageBlock } from "@/lib/business-assistant/blocks";
import { FileCard } from "./file-card";
import { OnboardingQuickReplies } from "./onboarding-quick-replies";
import { showModule } from "@/lib/dashboard/modules/actions";
import { parseQuestionMeta, type OnboardingQuickReply } from "@/lib/onboarding/assistant-chat-model";
import { AudioRecorder, primeVoiceCapture } from "@/components/onboarding/audio-recorder";
import { AssistantComposer } from "./composer";
import { Icon } from "@/components/dashboard/icon";
import type { Preview } from "@/lib/business-assistant/model";

import { WorkflowCard } from "./workflow-card";
import { WorkflowChangeReview } from "@/components/workflows/workflow-change-review";
import { PublicationReceiptView } from "@/components/workflows/publication-readiness";
import type { WorkflowCard as WorkflowCardData } from "@/lib/business-assistant/workflow";

import { assistantContextKey, pinnedWorkflowContext, continuesWorkflowRequest, workflowRequestHistory, type WorkflowRequestPin } from "./request-context";
import { sendAttemptFor, type SendAttempt } from "./send-attempt";

function MessageCopy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="assistant-message-copy"
      aria-label={copied ? "U kopjua" : "Kopjo mesazhin"}
      title={copied ? "U kopjua" : "Kopjo"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard may be unavailable */
        }
      }}
    >
      <Icon name={copied ? "check" : "copy"} size={14} />
    </button>
  );
}
type Result = {
  /** Phase 4b: the live reply's signed calculations and form (never stored; history shows their datasets read-only). */
  calculations?: Record<string, Record<string, unknown>>;
  form?: Record<string, unknown>;
  outcome?: { status?: string };
  /** The change was saved in a section the owner hid from the menu. */
  moduleHint?: { id: string; label: string };
  configuration?: import("@/lib/business-assistant/service").PlanResult["configuration"];
  configurationEffect?: import("@/lib/agents/configuration-contract").AgentConfigurationEffect;
  briefing?: import("@/lib/business-assistant/briefing-model").Briefing;
  persistence?: ConversationView;
  recovered?: boolean;
  actionPlan?: ActionPlan;
  publication?: import("@/lib/workflows/visual/publication-types").PublicationReadiness;
  receipt?: import("@/lib/workflows/visual/publication-types").PublicationReceipt;
  warning?: string;
  productImport?: ImportSource;
  clarifying?: boolean;
  choices?: string[];
  blocks?: MessageBlock[];
  message?: string;
  preview?: Preview;
  workflow?: WorkflowCardData;
  editableFlow?: boolean;
  token?: string;
  slots?: string[];
  bookingOffer?: Pick<BookingSelection, "serviceId" | "date" | "timezone"> & { serviceName: string };
  transcript?: string;
  error?: string;
  saved?: boolean;
  path?: string;
};
/** "para 2 orësh", "dje", "12 nën": when a conversation was last active. */
function lastActive(value: string) {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 1) return "tani";
  if (minutes < 60) return `para ${minutes} min`;
  if (minutes < 24 * 60) return `para ${Math.round(minutes / 60)} orësh`;
  if (minutes < 48 * 60) return "dje";
  return new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "short", timeZone: "Europe/Tirane" }).format(new Date(value));
}

export function BusinessAssistant({
  materialDraft,
  external,
  sendRef,
  slug,
  agentName,
  businessName,
  userName,
  inline = false,
  open,
  onClose,
  onOpen,
  modules,
  text,
  setText,
  mode,
  setMode,
  context,
  selectionLabel,
  panelWidth,
  setPanelWidth,
  requestKey = 0,
  userId,
  historyOpen,
  onHistoryClose,
  onHistoryOpen,
  resetRef,
  resumeRef,
}: {
  materialDraft: ReturnType<typeof import("./materials").useMaterialDraft>;
  external: boolean;
  requestKey?: number;
  userId: string;
  userName?: string;
  inline?: boolean;
  historyOpen: boolean;
  onHistoryClose: () => void;
  onHistoryOpen: () => void;
  resetRef: React.RefObject<(() => void) | null>;
  resumeRef: React.RefObject<((id: string) => void) | null>;
  sendRef: React.RefObject<((prompt?: string) => void) | null>;
  slug: string;
  agentName: string;
  businessName: string;
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
  modules: string[];
  text: string;
  setText: React.Dispatch<React.SetStateAction<string>>;
  mode: "text" | "audio";
  setMode: React.Dispatch<React.SetStateAction<"text" | "audio">>;
  context: AssistantUIContext;
  selectionLabel?: string;
  panelWidth: number;
  setPanelWidth: React.Dispatch<React.SetStateAction<number>>;
}) {
  const { materials, setMaterials, addFiles, addLink, removeMaterial, setSending, materialError, setMaterialError } = materialDraft;
  const materialProps = { items: materials, onFiles: addFiles, onLink: addLink, onRemove: removeMaterial };
  const router = useRouter();
  const language = useDashboardLanguage();
  const t = useDashboardTranslator();
  /** The latest real step of the plan request in flight (streaming only); null shows today's indicator. */
  const [progress, setProgress] = useState<Progress | null>(null);
  /** Verified readings the server sent before the answer (amendment 2): shown only as data read so far, in the waiting
   * bubble, and cleared at every end of the request. What the answer keeps comes from the stored reply alone. */
  const [provisional, setProvisional] = useState<ProvisionalUnit[]>([]);
  /** Dataset ids the waiting bubble showed in the request in flight, and, once it answers, for which reply (session only). */
  const shownWhileStreaming = useRef<string[]>([]);
  const [streamedShown, setStreamedShown] = useState<{ requestId: string; ids: ReadonlySet<string> } | null>(null);
  const addProvisional = (unit: string, raw: unknown) => {
    const read = readStoredSurface(raw);
    if (!read.ok) return;
    shownWhileStreaming.current = [...shownWhileStreaming.current, ...Object.keys(read.surface.data)];
    setProvisional(current => current.some(p => p.unit === unit) || current.length >= 8 ? current : [...current, { unit, surface: read.surface }]);
  };
  const step = progressLabel(progress);
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const wasVisible = useRef(false);
  const [workOpen, setWorkOpen] = useState(false);
  const workTrigger = useRef<HTMLButtonElement>(null);
  const composerRegion = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState<"plan" | "confirm" | "audio" | null>(null);
  const [launcherTarget, setLauncherTarget] = useState<HTMLElement | null>(null);
  useEffect(() => { setLauncherTarget(document.getElementById("personal-assistant-slot")); }, []);
  const archive = useAssistantHistory(userId, slug);
  const [moduleShown, setModuleShown] = useState<string | null>(null);
  const refreshHistory = useRef(archive.refreshThreads);
  refreshHistory.current = archive.refreshThreads;
  const [mobile, setMobile] = useState(false);
  // On the full Assistant page (desktop) the conversations stay beside the chat as a column.
  const historyPinned = inline && !mobile;
  useEffect(() => { if (historyOpen || historyPinned) void refreshHistory.current(); }, [historyOpen, historyPinned]);
  const { history, setHistory } = archive;
  // The view the owner changed on an earlier reply, for the next message of this conversation only (active-view.ts).
  const viewScope = `${slug}:${archive.view?.conversation.id ?? ""}`;
  const [activeView, dispatchView] = useReducer(nextActiveView, null);
  useEffect(() => { dispatchView({ type: "scope", scope: viewScope }); }, [viewScope]);
  const reportView = useCallback<ViewReport>(event => dispatchView(event.type === "applied" ? { ...event, scope: viewScope } : event), [viewScope]);
  const lastMessage = history.at(-1);
  const pendingOnboarding = lastMessage?.kind === "onboarding" && archive.view && !archive.view.conversation.pending_request
    ? parseQuestionMeta(lastMessage.meta) : null;
  // Profile questions are answered in the "Gati për klientët" card; an older
  // onboarding conversation still shows its quick replies here.
  const [result, setResult] = useState<Result | null>(null);
  /** Phase 4b: the one reply whose calculator and form may act (its request id), with its signed descriptors. */
  const [liveActions, setLiveActions] = useState<{ requestId: string; calculations?: Result["calculations"]; form?: Result["form"]; settled?: boolean } | null>(null);
  useEffect(() => { setModuleShown(null); }, [result]);
  const [recovered, setRecovered] = useState(false);
  const sendAttempt = useRef<SendAttempt | null>(null);
  const [error, setError] = useState("");
  const [outgoing, setOutgoing] = useState<string | null>(null);
  // One conversation: a full page at /assistant, a contextual panel elsewhere.
  const visible = inline || open || historyOpen;
  const [expanded, setExpanded] = useState(false);
  const [requestContext, setRequestContext] =
    useState<AssistantUIContext | null>(null);
  const lastContext = useRef("");
  const [requestLabel, setRequestLabel] = useState<string>();
  const previousMaterials = useRef<{ context: string; tokens: string[]; links: string[] } | null>(null);
  const workflowRequest = useRef<WorkflowRequestPin | null>(null);
  const requestGeneration = useRef(0);
  // The request whose finish may unlock the composer; a stopped one no longer can.
  const activeRequest = useRef(0);
  const recoveredView = useRef(archive.view);
  recoveredView.current = archive.view;
  useEffect(() => {
    const view = recoveredView.current;
    const snapshot = view?.plan?.snapshot;
    if (view?.messages.some(message => message.request_id === sendAttempt.current?.id && message.role === "assistant"))
      sendAttempt.current = null;
    requestGeneration.current++;
    workflowRequest.current = null;
    previousMaterials.current = null;
    lastContext.current = snapshot?.context ? assistantContextKey(slug, snapshot.context) : "";
    setRequestContext(snapshot?.context ?? null);
    setResult(snapshot ? { message: snapshot.message, preview: snapshot.preview, actionPlan: snapshot.actionPlan, configuration: snapshot.configuration } : null);
    setRecovered(hasRecoverableWork(snapshot));
  }, [archive.restoration, slug]);
  useEffect(() => {
    requestGeneration.current++;
    workflowRequest.current = null;
    previousMaterials.current = null;
    lastContext.current = "";
    setRequestContext(null);
    setResult(null);
  }, [requestKey, slug]);
  const abort = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const media = matchMedia("(max-width: 760px)");
    const sync = () => setMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const [viewport, setViewport] = useState({ bottom: 0, height: 0 });
  useEffect(() => {
    const visual = window.visualViewport;
    const sync = () =>
      setViewport({
        bottom: visual
          ? Math.max(0, window.innerHeight - visual.height - visual.offsetTop)
          : 0,
        height: visual?.height ?? window.innerHeight,
      });
    sync();
    visual?.addEventListener("resize", sync);
    visual?.addEventListener("scroll", sync);
    return () => {
      visual?.removeEventListener("resize", sync);
      visual?.removeEventListener("scroll", sync);
    };
  }, []);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    // Keep an open review above the assistant when switching to its mobile modal.
    const childModals = Array.from(el.querySelectorAll<HTMLDialogElement>("dialog:modal"));
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const retainFocus = wasVisible.current && focused && el.contains(focused);
    if (visible && !wasVisible.current) returnFocus.current = focused;
    childModals.forEach(child => child.close());
    if (el.open) el.close();
    if (visible) {
      if (mobile && !inline) el.showModal();
      else el.show();
      childModals.forEach(child => child.showModal());
      if (childModals.some(child => focused && child.contains(focused))) focused?.focus();
      else if (retainFocus) focused.focus({ preventScroll: true });
      else if (!wasVisible.current && !inline) composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    } else if (wasVisible.current && returnFocus.current?.isConnected) {
      returnFocus.current.focus();
    }
    wasVisible.current = visible;
  }, [visible, mobile, inline]);
  useEffect(() => {
    if (!visible || !mobile || inline) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {document.body.style.overflow = previous;};
  }, [visible, mobile, inline]);
  useEffect(() => {
    if (visible) {
      const body = end.current?.closest<HTMLElement>(".assistant-body");
      if (!body) return;
      const plan = result?.actionPlan ? body.querySelector(".action-plan") : null;
      const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
      // Scroll the conversation, not Home behind its sticky mobile header.
      const topOf = (element: Element) =>
        body.scrollTop + element.getBoundingClientRect().top - body.getBoundingClientRect().top - parseFloat(getComputedStyle(body).paddingTop);
      const bottom = body.scrollHeight - body.clientHeight;
      // An answer taller than the panel opens below its question, which stays in view; the rest is one scroll away.
      const question = !outgoing && !error && lastMessage?.role === "assistant" ? [...body.querySelectorAll(".assistant-message-user")].at(-1) : null;
      const asked = question ? topOf(question) : 0;
      // Already near the top: nothing moves when the answer arrives.
      if (!plan && question && asked >= body.scrollTop && asked - body.scrollTop < body.clientHeight / 3) return;
      const top = plan ? topOf(plan) : question ? Math.min(bottom, asked) : bottom;
      if (Math.abs(top - body.scrollTop) > 1) body.scrollTo({ top, behavior });
    }
  // The last message, not the whole history: older messages loaded above do not move the reader to the end.
  }, [lastMessage, result, visible, outgoing, error]);
  function returnToConversation() {
    setWorkOpen(false);
    requestAnimationFrame(() => workTrigger.current?.focus());
  }
  /** `onProgress`: a plan request may take the turn's real steps as a stream; every other request stays JSON. */
  async function request(body: FormData | Record<string, unknown>, onProgress?: (progress: Progress) => void, onData?: OnData) {
    const streaming = Boolean(onProgress) && !(body instanceof FormData) && body.mode === "plan" && canStream();
    const answer = await postAnswer(`/api/business-assistant?slug=${encodeURIComponent(slug)}`,
      body instanceof FormData ? body : JSON.stringify({ ...body, language }),
      { signal: AbortSignal.any([abort.current.signal, AbortSignal.timeout(100000)]), stream: streaming },
      progress => { if (!abort.current.signal.aborted) onProgress?.(progress); }, fetch,
      (unit, surface) => { if (!abort.current.signal.aborted) onData?.(unit, surface); });
    if (abort.current.signal.aborted) throw new Error("Kërkesa u ndërpre.");
    // A stream's terminal event carries today's body: from here both paths are the same code.
    const settled = settle(answer);
    const data = settled.data as Result;
    if (!settled.ok) {
      if (data.publication) setResult(previous => previous ? { ...previous, token: undefined, publication: data.publication,
        workflow: previous.workflow ? { ...previous.workflow, publication: data.publication } : undefined } : { publication: data.publication });
      throw Object.assign(new Error(data.error || "Kërkesa nuk përfundoi."), { outcome: data.outcome?.status });
    }
    if (data.persistence) archive.accept(data.persistence, Boolean(data.recovered));
    return data;
  }
  /** The owner's message of a request that only read and was interrupted: asking it again is safe. */
  function retryText(message: ChatMessage) {
    if (message.kind !== "interrupted" || message.outcome?.status !== "read_failed" || !message.request_id) return undefined;
    return history.find(item => item.role === "user" && item.request_id === message.request_id)?.content;
  }
  /** Stops waiting here only; the server may still finish, and its answer appears in the history. */
  function stopWaiting() {
    requestGeneration.current++;
    activeRequest.current++;
    locked.current = false;
    archive.inFlight.current = false;
    setOutgoing(null);
    setSending(false);
    setBusy(null);
    setProgress(null);
    setProvisional([]);
    setError("U ndal pritja këtu. Nëse kërkesa përfundon, përgjigjja shfaqet te historiku.");
  }
  async function analyze(event?: React.FormEvent, requestText?: string, onboarding?: OnboardingQuickReply, bookingSelection?: BookingSelection, fresh = false) {
    event?.preventDefault();
    if (locked.current || (!(requestText ?? text).trim() && !materials.length)) return;
    locked.current = true;
    archive.inFlight.current = true;
    setWorkOpen(false);
    setBusy("plan");
    setProgress(null);
    setProvisional([]);
    shownWhileStreaming.current = [];
    const requestId = ++activeRequest.current;
    setSending(true);
    setError("");
    if (!bookingSelection) setResult(null);
    const input = (requestText ?? text).trim();
    if (requestText === undefined) setText("");
    setOutgoing(input || null);
    const contextKey = assistantContextKey(slug, context);
    const generation = requestGeneration.current;
    const pin = workflowRequest.current?.scope === contextKey ? workflowRequest.current : null;
    const effectiveContext = pinnedWorkflowContext(context, pin);
    const materialContext = `${slug}:${JSON.stringify(effectiveContext)}`;
    setRequestContext(effectiveContext);
    if (!pin) setRequestLabel(selectionLabel);
    if (effectiveContext.page === "workflows" && effectiveContext.workflowSelection) workflowRequest.current = pin ?? { scope: contextKey, context: effectiveContext, history: [] };
    try {
      const conversation = await archive.ensureConversation();
      const attemptKey = JSON.stringify([conversation.id, input, bookingSelection ?? null, effectiveContext, materials.map(m => m.name)]);
      sendAttempt.current = sendAttemptFor(sendAttempt.current, attemptKey, fresh);
      const tokens: string[] = [];
      for (const item of materials) {
        if (!item.file) continue;
        if (item.token) { tokens.push(item.token); continue; }
        setMaterials(current => current.map(m => m.id === item.id ? { ...m, status: "Po ngarkohet dhe lexohet…" } : m));
        const form = new FormData(); form.set("file", item.file);
        const response = await fetch(`/api/business-assistant/upload?slug=${encodeURIComponent(slug)}`, { method: "POST", body: form, signal: abort.current.signal });
        const uploaded = await response.json();
        if (!response.ok || !uploaded.attachment?.token) throw new Error(uploaded.error || "Skedari nuk u ngarkua.");
        tokens.push(uploaded.attachment.token);
        setMaterials(current => current.map(m => m.id === item.id ? { ...m, token: uploaded.attachment.token, status: "Gati" } : m));
      }
      const pastedLinks = (input.match(/https?:\/\/[^\s<>"']+/g) ?? []).map(url => url.replace(/[.,;!?)}\]]+$/, ""));
      const reuse = !materials.length && !pastedLinks.length && previousMaterials.current?.context === materialContext ? previousMaterials.current : null;
      const materialTokens = reuse?.tokens ?? tokens;
      const materialLinks = [...new Set([...(pastedLinks.length ? [] : reuse?.links ?? []), ...materials.flatMap(item => item.url ? [item.url] : []), ...pastedLinks])];
      const data = await request({
        conversationId: conversation.id, revision: conversation.revision, requestId: sendAttempt.current.id,
        mode: "plan",
        attachments: bookingSelection ? [] : materialTokens,
        links: bookingSelection ? [] : materialLinks,
        text: input,
        history: pin ? workflowRequestHistory(pin.history) : lastContext.current === contextKey ? history.slice(-6) : [],
        context: withActiveView(effectiveContext, activeView, `${slug}:${conversation.id}`),
        assistantName: agentName,
        ...(onboarding ? { onboarding } : {}),
        ...(bookingSelection ? { bookingSelection } : {}),
        ...(!bookingSelection && lastContext.current === contextKey && (result?.workflow?.proposed || result?.editableFlow) && result.token ? { pendingToken: result.token } : {}),
      }, step => { if (requestId === activeRequest.current) setProgress(step); },
      (unit, surface) => { if (requestId === activeRequest.current) addProvisional(unit, surface); });
      if (generation !== requestGeneration.current) return;
      setStreamedShown(shownWhileStreaming.current.length && sendAttempt.current
        ? { requestId: sendAttempt.current.id, ids: new Set(shownWhileStreaming.current) } : null);
      // Only the newest reply's actions are live; a reply without any ends the previous one's.
      if (!data.briefing) setLiveActions(data.persistence && (data.calculations || data.form) && sendAttempt.current
        ? { requestId: sendAttempt.current.id, calculations: data.calculations, form: data.form } : null);
      if (!data.briefing) previousMaterials.current = { context: materialContext, tokens: materialTokens, links: materialLinks };
      workflowRequest.current = data.briefing ? workflowRequest.current : effectiveContext.page === "workflows" && effectiveContext.workflowSelection && continuesWorkflowRequest(data) ? {
        scope: contextKey, context: effectiveContext,
        history: [...(pin?.history ?? []), { role: "user", content: input }, { role: "assistant", content: data.message || "Kontrollo propozimin." }],
      } : null;
      if (!data.briefing) lastContext.current = contextKey;
      if (!data.persistence) setHistory((prev) => [
        ...prev.slice(-78),
        { role: "user", content: input, materials: [...materials.map(({name, preview, url, size}) => ({name, preview, url, size})), ...pastedLinks.filter(url => !materials.some(item => item.url === url)).map(url => ({name: url, url}))] },
        { role: "assistant", content: data.message || "Kontrollo propozimin.", blocks: parseBlocks(data.blocks) },
      ]);
      setResult(data.briefing ? result : data);
      if (data.saved) router.refresh();
      if (!data.briefing) setWorkOpen(Boolean(data.preview && data.token));
      if (data.briefing) { setRequestContext(requestContext); setRequestLabel(requestLabel); }
      if (!data.briefing) setRecovered(Boolean(data.recovered));
      sendAttempt.current = null;
      if (requestText === undefined) setText("");
      setMaterials([]);
      setMaterialError("");
    } catch (e) {
      if (generation !== requestGeneration.current) return;
      if (bookingSelection) {
        setError(e instanceof Error ? e.message : "Rezervimi nuk u përgatit.");
        const attempt = sendAttempt.current;
        if (archive.view && attempt) {
          const reply = await archive.refreshAfterBookingReview(archive.view.conversation.id, attempt.id).catch(() => undefined);
          if (reply === "interrupted" && sendAttempt.current === attempt) sendAttempt.current = null;
        }
        return;
      }
      setResult(null);
      setError(e instanceof Error ? e.message : "Kërkesa nuk përfundoi.");
      // Typed text goes back to the composer; a chip or a retry stays in the history and the owner's draft is kept.
      if (requestText === undefined) setText((current) => (current.trim() ? current : input));
      if (archive.view) void archive.selectThread(archive.view.conversation);
    } finally {
      // A request the owner stopped has already unlocked the composer.
      if (requestId === activeRequest.current) {
        setOutgoing(null);
        locked.current = false;
        archive.inFlight.current = false;
        setSending(false);
        setBusy(null);
        setProgress(null);
        setProvisional([]);
      }
    }
  }
  useEffect(() => {
    sendRef.current = (prompt?: string) => {
      setMode("text");
      onOpen();
      void analyze(undefined, prompt);
    };
    return () => {
      sendRef.current = null;
    };
  });
  async function closeProposal() {
    if (locked.current) return;
    const generation = requestGeneration.current;
    locked.current = true;
    archive.inFlight.current = true;
    setBusy("confirm");
    setError("");
    try {
      if (archive.view?.plan) await archive.closePlan();
      else setHistory(previous => [...previous, { role: "assistant", content: "Propozimi u mbyll pa u zbatuar." }]);
      if (generation !== requestGeneration.current) return;
      setWorkOpen(false);
      workflowRequest.current = null;
      setRequestContext(null);
      setResult(null);
      setRecovered(false);
      requestAnimationFrame(() => composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus());
    } catch (error) {
      if (generation === requestGeneration.current) setError((error as Error).message);
    } finally {
      locked.current = false;
      archive.inFlight.current = false;
      setBusy(null);
    }
  }
  async function confirm() {
    if (locked.current || !result?.token) return;
    locked.current = true;
    archive.inFlight.current = true;
    setBusy("confirm");
    setSending(true);
    setError("");
    try {
      const conversation = await archive.ensureConversation();
      const key = `confirm:${conversation.id}:${result.token}`;
      if (sendAttempt.current?.key !== key) sendAttempt.current = { key, id: crypto.randomUUID() };
      const data = await request({ mode: "confirm", token: result.token, conversationId: conversation.id, revision: conversation.revision, requestId: sendAttempt.current.id });
      sendAttempt.current = null;
      workflowRequest.current = null;
      setRequestContext(null);
      setResult(data);
      setWorkOpen(false);
      requestAnimationFrame(() => composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus());
      if (!data.persistence) setHistory((prev) => [
        ...prev,
        { role: "assistant", content: data.message || "Ndryshimi u ruajt." },
      ]);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ruajtja nuk përfundoi.");
      setResult(previous => previous ? { ...previous, token: undefined } : null);
      if (archive.view) void archive.selectThread(archive.view.conversation);
    } finally {
      locked.current = false;
      archive.inFlight.current = false;
      setBusy(null);
      setSending(false);
    }
  }
  /**
   * Phase 4b: confirms a change prepared from a reply's form or calculation, through the same durable confirm turn as
   * the proposal card (one request id per ticket: a repeated click or a lost answer never runs it twice). The outcome is
   * the server's code; without one it is uncertain, never a success read from text.
   */
  async function confirmInline(token: string): Promise<ConfirmResult> {
    if (locked.current) return { status: "failed", message: "Prit sa të përfundojë kërkesa tjetër, pastaj përgatite përsëri." };
    locked.current = true;
    archive.inFlight.current = true;
    setSending(true);
    setError("");
    try {
      const conversation = await archive.ensureConversation();
      const key = `confirm:${conversation.id}:${token}`;
      if (sendAttempt.current?.key !== key) sendAttempt.current = { key, id: crypto.randomUUID() };
      const data = await request({ mode: "confirm", token, conversationId: conversation.id, revision: conversation.revision, requestId: sendAttempt.current.id });
      sendAttempt.current = null;
      router.refresh();
      // Done (or already done): this reply's actions do not prepare again.
      setLiveActions(current => current ? { ...current, settled: true } : current);
      return data.recovered && !data.saved ? { status: "uncertain", message: data.message } : { status: "completed", message: data.message };
    } catch (e) {
      const code = (e as { outcome?: unknown }).outcome;
      if (code !== "failed" && code !== "expired") setLiveActions(current => current ? { ...current, settled: true } : current);
      if (archive.view) void archive.selectThread(archive.view.conversation);
      return { status: code === "failed" || code === "expired" ? code : "uncertain", message: e instanceof Error ? e.message : null };
    } finally {
      locked.current = false;
      archive.inFlight.current = false;
      setSending(false);
    }
  }
  const actionAdapter = useMemo<ActionAdapter>(() => ({
    calculate: registryCalculate,
    calculations: liveActions?.calculations,
    prepare: async (_slug, req) => {
      if (!liveActions || liveActions.settled) return { ok: false, message: "Ky veprim përfundoi. Kërkoje përsëri te Asistenti për një ndryshim të ri." };
      const descriptor = req.kind === "form" ? liveActions.form : liveActions.calculations?.[req.dataset];
      if (!descriptor) return { ok: false, message: "Ky veprim nuk është më i disponueshëm. Kërkoje përsëri te Asistenti." };
      // Only the owner's own inputs: the calculation's verified values are the server's, read again there.
      const inputs = (descriptor as { inputs?: Record<string, { editable?: boolean }> }).inputs ?? {};
      const body = req.kind === "form" ? { form: descriptor, values: req.input }
        : { calculation: descriptor, inputs: Object.fromEntries(Object.entries(req.values).filter(([k]) => inputs[k]?.editable)) };
      return prepareOperation(slug, body);
    },
    confirm: (_slug, prepared) => confirmInline(prepared.token),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [liveActions, slug]);
  async function transcribe(file: File) {
    if (locked.current) return;
    locked.current = true;
    setBusy("audio");
    setSending(true);
    setError("");
    try {
      const body = new FormData();
      body.set("audio", file);
      body.set("answers", "{}");
      const data = await request(body);
      setText(data.transcript || "");
      setMode("text");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audioja nuk u lexua.");
    } finally {
      locked.current = false;
      setBusy(null);
      setSending(false);
    }
  }
  function reset() {
    if (locked.current) return;
    setWorkOpen(false);
    previousMaterials.current = null;
    setMaterials([]);
    setMaterialError("");
    requestGeneration.current++;
    workflowRequest.current = null;
    lastContext.current = "";
    setRequestContext(null);
    archive.newThread();
    setResult(null);
    setText("");
    setError("");
    setMode("text");
  }
  function resumeAttentionThread(id: string) {
    if (locked.current) return;
    reset();
    void archive.selectThread({ id });
    onOpen();
  }
  useEffect(() => {
    resumeRef.current = resumeAttentionThread;
    return () => { resumeRef.current = null; };
  });
  // Reopened after the conversation went quiet (30 minutes, nothing waiting): start on a new one and offer the old.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current && !busy && !locked.current && archive.idle()) {
      const quiet = archive.view?.conversation ?? null;
      reset();
      archive.rememberPrevious(quiet);
    }
    wasOpen.current = open;
  });
  useEffect(() => {
    resetRef.current = reset;
    return () => { resetRef.current = null; };
  });
  const WelcomeHeading = inline ? "h1" : "h3";
  return (
    <>
      {launcherTarget && createPortal(
        <PersonalAssistantWidget hidden={visible} onOpen={onOpen} />,
        launcherTarget,
      )}
      <dialog
        ref={dialog}
        className={`business-assistant assistant-workspace-panel ${inline ? "assistant-page" : ""} ${historyOpen || historyPinned ? "history-open" : ""} ${context.page === "home" ? "is-home" : ""} ${expanded ? "is-expanded" : ""} ${mode === "audio" ? "is-voice" : ""}`}
        style={
          {
            "--assistant-panel-width": `${panelWidth}px`,
            "--assistant-viewport-height": `${viewport.height || 800}px`,
            "--assistant-keyboard-bottom": `${viewport.bottom}px`,
            "--assistant-viewport-top": `${typeof window !== "undefined" ? window.visualViewport?.offsetTop ?? 0 : 0}px`,
          } as React.CSSProperties
        }
        aria-labelledby="business-assistant-title"
        onCancel={(event) => {
          event.preventDefault();
          if (historyOpen) onHistoryClose();
          else if (mobile && workOpen && result?.preview) { event.preventDefault(); returnToConversation(); }
          else if (!inline) onClose();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !mobile && event.target instanceof Element && event.target.closest("dialog") === dialog.current) {
            if (historyOpen) onHistoryClose(); else if (!inline) onClose();
          }
        }}
      >
        <header className="assistant-heading">
          <PersonalAssistantAvatar />
          <div>
            <h2 id="business-assistant-title">{agentName} <span className="assistant-identity-role">— Asistenti yt</span></h2>
            <p>
              Për biznesin {businessName}
            </p>
          </div>
          {!historyPinned && <button type="button" className="personal-assistant-settings" onClick={onHistoryOpen} aria-label="Historiku i asistentit" aria-expanded={historyOpen} aria-controls="assistant-history"><Icon name="history" size={17} /></button>}
          {mobile && !inline && (
            <button
              type="button"
              className="assistant-expand"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? "Zvogëlo bisedën" : "Zgjero bisedën"}
            >
              {expanded ? "↙" : "↗"}
            </button>
          )}
          {!inline && <button
            type="button"
            className="assistant-close"
            onClick={onClose}
            aria-label="Mbyll bisedën"
          >
            ×
          </button>}
        </header>
        {!mobile && !inline && (
          <label className="assistant-panel-resize">
            Gjerësia e panelit
            <input
              type="range"
              min="360"
              max="600"
              step="20"
              value={panelWidth}
              onChange={(e) => setPanelWidth(Number(e.target.value))}
            />
          </label>
        )}
        <div className={`assistant-body ${!history.length && !outgoing && !result && !error ? "is-empty" : ""}`} aria-busy={Boolean(busy)}>
          <div className="assistant-context-status" aria-label="Konteksti i kërkesës" role="status">
            <span>{businessName} · {inline ? "Asistenti" : contextLabel(context)}{selectionLabel ? ` · ${selectionLabel}` : context.entityId ? ` · Elementi ${context.entityId.slice(0, 8)}` : ""}</span>
            {!!history.length && lastContext.current !== assistantContextKey(slug, context) && <p>Faqja ose zgjedhja ndryshoi. {agentName} përdor historikun e autorizuar të kësaj bisede dhe kontekstin e faqes; objektivi i një plani të hapur nuk ndryshon nga navigimi.</p>}
            {workflowRequest.current?.scope === assistantContextKey(slug, context) && <p>Kërkesa në vazhdim mbetet te rrjedha/nyja fillestare{requestLabel ? `: ${requestLabel}` : ""}. Për një zgjedhje tjetër, nis bisedë të re.</p>}
            {context.workflowSelection?.dirty && <p>Ka ndryshime të paruajtura në editor. Ruaji ose anuloji atje përpara se të aplikosh një ndryshim me {agentName}.</p>}
            {(result?.preview || result?.actionPlan) && requestContext && assistantContextKey(slug, requestContext) !== assistantContextKey(slug, context) && <p>Propozimi i hapur i përket: {contextLabel(requestContext)}{requestLabel ? ` · ${requestLabel}` : ""}. Navigimi nuk e ndryshon objektivin e tij.</p>}
          </div>
          {archive.loading && !history.length && <p role="status">Po ngarkohet biseda…</p>}
          {archive.warning && <p role="alert">{archive.warning}</p>}
          {archive.view?.conversation.pending_request && !busy && <p role="status">Ka një kërkesë pa përgjigje të konfirmuar. Mund të jetë në përpunim ose e ndërprerë; asnjë veprim nuk përsëritet automatikisht.</p>}
          {recovered && <div className="assistant-recovery" role="status"><strong>Plan i rikthyer — jo autorizim për ekzekutim</strong><p>{archive.view?.recovery?.message || "Gatishmëria e mëparshme është historike. Rishqyrto përpara çdo veprimi."}</p>
            <button type="button" disabled={Boolean(busy)} onClick={() => { setText(`Rishqyrto planin e ruajtur dhe përgatit propozim të ri, pa ekzekutuar ose publikuar: ${archive.view?.plan?.snapshot.request ?? ""}`); composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus(); }}>Rishqyrto me {agentName}</button></div>}
          {archive.view?.before && <button type="button" disabled={Boolean(busy)} onClick={() => void archive.olderMessages()}>Mesazhe më të vjetra</button>}
          <AssistantFollowUps key={`attention:${userId}:${slug}`} slug={slug} active={visible && mode === "text" && !historyOpen} paused={Boolean(busy)} onResume={resumeAttentionThread} />
          {mode === "text" && !history.length && !outgoing && !result && (
            <div className="assistant-welcome">
              {archive.previous && !archive.loading && <button type="button" className="assistant-continue" disabled={Boolean(busy)}
                onClick={() => { if (locked.current) return; reset(); void archive.continuePrevious(); }}>
                <Icon name="history" size={16} />
                <span>Vazhdo bisedën e fundit<small>{archive.previous.title || "Bisedë"} · {lastActive(archive.previous.updated_at)}</small></span>
              </button>}
              {inline && <div className="assistant-welcome-mark" aria-hidden="true"><Icon name="spark" size={36} /></div>}
              <WelcomeHeading>{inline ? `Si mund të të ndihmoj${userName ? `, ${userName.trim().split(/\s+/)[0]}` : ""}?` : "Çfarë dëshiron të dish ose të ndryshosh?"}</WelcomeHeading>
              <p>
                Pyet për biznesin ose kërko një ndryshim. Çdo ndryshim e konfirmon ti.
              </p>
              <div className="assistant-examples">
                {businessGoals(context, modules, external).map(
                  ({ text: example }) => (
                    <button
                      type="button"
                      key={example}
                      onClick={() => {
                        setText(example);
                        setMode("text");
                        composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
                      }}
                      disabled={Boolean(busy)}
                    >
                      <Icon name="spark" size={16} />
                      {example}
                      <span aria-hidden="true">↗</span>
                    </button>
                  ),
                )}
              </div>
            </div>
          )}
          <ViewReporter report={reportView}><div
            className="assistant-conversation"
            role="log"
            aria-label={`Biseda me ${agentName}`}
          >
            {history.map((message, i) => {
              return <div
                key={i}
                className={`assistant-message assistant-message-${message.role}`}
              >
                {message.role === "assistant"
                  ? <ActionProvider slug={slug} adapter={actionAdapter}
                      live={Boolean(liveActions && message.request_id === liveActions.requestId && message.role === "assistant" && message.kind !== "interrupted")}>
                      <AssistantMessageBody content={message.content} blocks={message.blocks} slug={slug}
                        shown={streamedShown && message.request_id === streamedShown.requestId ? streamedShown.ids : undefined} /></ActionProvider>
                  : <p>{message.content}</p>}
                {message.kind === "backend_outcome" && <small>Njoftim historik i backend-it · jo miratim për veprim të ri</small>}
                {message.kind === "interrupted" && (message.outcome?.status === "read_failed"
                  ? i === history.length - 1 && retryText(message) && <div className="assistant-retry"><button type="button" className="btn btn-ghost" disabled={Boolean(busy)}
                      onClick={() => void analyze(undefined, retryText(message), undefined, undefined, true)}>Pyet përsëri</button></div>
                  : message.outcome?.status === "failed" || message.outcome?.status === "expired" ? null
                  : <small>Rezultat i pakonfirmuar. Kontrollo gjendjen para se ta përsëritësh.</small>)}
                {message.kind === "notice" && <Link className="btn btn-ghost assistant-notice-link" href={`/b/${slug}/billing`}>Shiko paketat</Link>}
                {message.materials?.length ? <div className="unified-attachments">{message.materials.map((item, index) => <FileCard key={index} item={item}/>)}</div> : null}
                {message.role === "assistant" && (
                  <div className="assistant-message-actions">
                    <MessageCopy text={message.content} />
                  </div>
                )}
              </div>;
            })}
            {outgoing && (
              <div className="assistant-message assistant-message-user">
                <p>{outgoing}</p>
                <small className="chat-receipt">Po dërgohet…</small>
              </div>
            )}
            {busy === "plan" && <WaitingBubble step={step} provisional={provisional} slug={slug} t={t} />}
          </div></ViewReporter>
          {result?.moduleHint && !busy && moduleShown !== "dismissed" && (
            <div className="assistant-module-hint" role="status">
              <p>{moduleShown ?? <>Seksioni <strong>“{result.moduleHint.label}”</strong> është i fshehur në menu. Do ta shfaqësh?</>}</p>
              {!moduleShown && <div className="assistant-module-hint-actions">
                <button type="button" className="is-primary" onClick={async () => {
                  const outcome = await showModule(slug, result.moduleHint!.id);
                  setModuleShown(outcome.error ?? outcome.success ?? null);
                  if (outcome.success) router.refresh();
                }}>Po, shfaqe</button>
                <button type="button" onClick={() => setModuleShown("dismissed")}>Jo</button>
              </div>}
              <Link className="assistant-module-hint-all" href={`/b/${encodeURIComponent(slug)}/settings/modules`}>Shiko të gjitha modulet →</Link>
            </div>
          )}
          {pendingOnboarding && !busy && !outgoing && (
            <OnboardingQuickReplies question={pendingOnboarding} disabled={Boolean(busy) || archive.loading}
              onReply={(label, reply) => void analyze(undefined, label, reply)} />
          )}
          {result?.bookingOffer && Boolean(result.slots?.length) && <BookingElicitation
            key={JSON.stringify([archive.view?.conversation.id, result.bookingOffer, result.slots])}
            offer={result.bookingOffer} times={result.slots!} busy={Boolean(busy) || Boolean(materials.length)}
            onReview={(selection, description) => void analyze(undefined, description, undefined, selection)} />}
          {result?.choices?.length ? <div className="assistant-quick-actions">{result.choices.map(choice=><button type="button" key={choice} disabled={Boolean(busy)} onClick={()=>{setMode("text");void analyze(undefined,choice);}}>{choice}</button>)}</div> : null}
          {result?.productImport && <ProductCsvImport key={result.productImport.token} slug={slug} initialSource={result.productImport} />}
          {result?.actionPlan && <ActionPlanReview key={`${result.actionPlan.id}:${archive.restoration}`} plan={result.actionPlan} slug={slug} businessName={businessName} busy={Boolean(busy)}
            onExecute={value=>void analyze(undefined,value)} initialPreferences={archive.view?.plan?.preferences} onSavePreferences={archive.view?.plan ? archive.savePreferences : undefined}
            recoveryBlocked={recovered && !archive.view?.recovery?.verified} onAssessment={assessment => {
            const planId = result.actionPlan!.id;
            setResult(current => current?.actionPlan?.id === planId ? { ...current, actionPlan: refreshPlanCapability(current.actionPlan, assessment) } : current);
            router.refresh();
          }} onRequest={value => {
            setMode("text"); setText(value);
            requestAnimationFrame(() => composerRegion.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus());
          }} />}
          {result?.workflow && <details className="assistant-process-details"><summary>Shiko procesin dhe provat</summary><WorkflowCard key={JSON.stringify(result.workflow)} data={result.workflow} slug={slug} pending={Boolean(result.token)} onRequest={value => { setMode("text"); setText(value); }} /></details>}
          {result?.preview && (
            <button ref={workTrigger} type="button" className="assistant-work-trigger"
              aria-controls="assistant-work-detail" aria-expanded={workOpen}
              onClick={() => { setWorkOpen(true); }}>
              <span><strong>{result.preview.title}</strong><small>{recovered ? "Plan i rikthyer · kërkon rishqyrtim" : "Në pritje të konfirmimit"}</small></span>
              <span>Shiko ndryshimin →</span>
            </button>
          )}
          {(result?.preview || recovered && archive.view?.plan) && <button type="button" className="assistant-secondary"
            disabled={Boolean(busy) || archive.loading} onClick={() => void closeProposal()}>Mbyll propozimin pa e zbatuar</button>}
          {result?.configuration && <section className="assistant-work-detail" aria-label="Progresi i konfigurimit">
            <strong>{result.configuration.state === "completed" ? "Konfigurimi përfundoi" : "Konfigurimi kërkon vazhdim"}</strong>
            <p>{result.configuration.completed.length}/{result.configuration.total} hapa të përfunduar</p>
            <ul>{result.configuration.completed.map((step,index)=><li key={index}>{step}</li>)}</ul>
            {result.configuration.state === "blocked" && <button type="button" disabled={Boolean(busy)} onClick={()=>void analyze(undefined,`Vazhdo konfigurimin ${result.configuration!.planId} brenda kërkesës së ruajtur. Mos përsërit hapat e kryer.`)}>Vazhdo me asistentin</button>}
          </section>}
          {result?.saved && !result.configuration && (
            <div className="assistant-success" role="status">
              <Icon name="check" size={22} />
              <div>
                <strong>{result.message}</strong>
                {result.configurationEffect && <AgentEffectObservation effect={result.configurationEffect} />}
                {result.receipt && <PublicationReceiptView receipt={result.receipt} />}
                {result.warning && <p>{result.warning}</p>}
                {result.path && (
                  <Link href={`/b/${slug}/${result.path}`} onClick={onClose}>
                    Shiko ndryshimin →
                  </Link>
                )}
              </div>
            </div>
          )}
          {error && (
            <p className="assistant-error" role="alert">
              {error}
            </p>
          )}
          {busy && (
            <p className="assistant-working" role="status">
              {busy === "audio"
                ? "Po kthej audion në tekst…"
                : busy === "confirm"
                  ? "Po ruaj ndryshimin…"
                  : "Po analizoj kërkesën dhe të dhënat…"}
            </p>
          )}
          <div ref={end} />
        </div>
        <div ref={composerRegion} className="assistant-composer">
          {materialError && <p className="assistant-error" role="alert">{materialError}</p>}
          <div className="assistant-composer-top">
            {mode === "audio" ? <button type="button" className="assistant-write-instead" disabled={Boolean(busy)} onClick={() => setMode("text")}>
              <Icon name="edit" size={16} /> Shkruaj
            </button> : <small>Ndryshimet i konfirmon ti.</small>}
            <button type="button" className="assistant-reset assistant-reset-icon" onClick={reset} disabled={Boolean(busy)} aria-label="Bisedë e re" title="Bisedë e re">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          </div>
          {mode === "text" ? (
            <AssistantComposer {...materialProps} id="business-assistant-input" label={`Shkruaji ${agentName}`} value={text} busy={Boolean(busy) || archive.loading} multiline
              onChange={setText}
              onSubmit={() => void analyze()} onVoice={() => { primeVoiceCapture(); setMode("audio"); }}
              onStop={busy === "plan" ? stopWaiting : undefined} />
          ) : (
            visible && <AudioRecorder variant="assistant" purpose="request" busy={Boolean(busy)} onAnalyze={transcribe} onBack={() => setMode("text")} analyzeLabel="Ktheje në tekst" />
          )}
        </div>
        {visible && workOpen && result?.preview && <ConfirmationDialog
          preview={result.preview} busy={Boolean(busy)} canConfirm={Boolean(result.token)}
          notice={result.preview.agentConfiguration ? <AgentInstructionNotice preview={result.preview} slug={slug} /> : undefined}
          recovered={recovered} error={error} onConfirm={() => void confirm()}
          onClose={() => { setWorkOpen(false); workTrigger.current?.focus(); }}>
          {result.workflow?.semanticSummary && result.workflow.proposed
            ? <WorkflowChangeReview before={result.workflow.workspace.graph} after={result.workflow.proposed}
                summary={result.workflow.semanticSummary} simulation={result.workflow.simulation} /> : undefined}
        </ConfirmationDialog>}
      <AssistantHistory open={historyOpen || historyPinned} pinned={historyPinned} mobile={mobile} assistantName={agentName} businessName={businessName}
        selectedId={archive.view?.conversation.id} threads={archive.threads} busy={Boolean(busy) || archive.loading}
        loading={archive.loading || archive.listLoading} warning={archive.warning} onClose={onHistoryClose}
        onSelect={thread => {
          if (locked.current) return;
          reset(); void archive.selectThread(thread);
          onHistoryClose(); if (!inline) onOpen();
        }} onNew={() => { reset(); onHistoryClose(); if (!inline) onOpen(); }}
        onRename={archive.rename} onDelete={archive.remove}
        onMore={archive.next ? () => void archive.moreThreads() : undefined} />
      </dialog>
    </>
  );
}
