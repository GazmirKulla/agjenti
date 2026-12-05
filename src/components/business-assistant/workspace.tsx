"use client";
import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { usePathname } from "next/navigation";
import { useMaterialDraft } from "./materials";
import { BusinessAssistant } from "./panel";
import { defaultPersonalAssistantName } from "@/lib/business-assistant/identity";
import { clearLegacyAssistantAppearance } from "./appearance";
import {
  contextFromPath,
  type AssistantUIContext,
} from "@/lib/business-assistant/context";

export type CatalogAssistantContext = {
  searchQuery: string;
  filters: { status: string };
  selectedEntityIds: string[];
  selectionLabel?: string;
};
type PageAssistantContext = Partial<CatalogAssistantContext> & Pick<AssistantUIContext, "workflowSelection" | "entityId" | "entityType">;
type Workspace = ReturnType<typeof useMaterialDraft> & {
  setPageContext: Dispatch<
    SetStateAction<{ path: string; data: PageAssistantContext } | null>
  >;
  /** Sends a request in the open conversation; with a prompt, that text is sent instead of the composer's. */
  send: (prompt?: string) => void;
  sendRef: React.RefObject<((prompt?: string) => void) | null>;
  slug: string;
  panelWidth: number;
  setPanelWidth: Dispatch<SetStateAction<number>>;
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  mode: "text" | "audio";
  setMode: Dispatch<SetStateAction<"text" | "audio">>;
  context: AssistantUIContext;
  selectionLabel?: string;
  modules: string[];
  external: boolean;
  name: string;
  assistantName: string;
  launch: (text?: string) => void;
  requestKey: number;
  userId: string;
  userName?: string;
  historyOpen: boolean;
  setHistoryOpen: Dispatch<SetStateAction<boolean>>;
  resetRef: React.RefObject<(() => void) | null>;
  resumeRef: React.RefObject<((id: string) => void) | null>;
};
const AssistantContext = createContext<Workspace | null>(null);
export const useAssistantWorkspace = () => useContext(AssistantContext);
export function AssistantWorkspaceProvider({
  children,
  slug,
  name,
  modules,
  external,
  userId,
  userName,
}: {
  children: ReactNode;
  slug: string;
  name: string;
  modules: string[];
  external: boolean;
  userId: string;
  userName?: string;
}) {
  const materialDraft = useMaterialDraft();
  useEffect(() => { clearLegacyAssistantAppearance(); }, []);
  const pathname = usePathname();
  const sendRef = useRef<((prompt?: string) => void) | null>(null);
  const resetRef = useRef<(() => void) | null>(null);
  const resumeRef = useRef<((id: string) => void) | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [requestKey, setRequestKey] = useState(0);
  const [panelWidth, setPanelWidth] = useState(440);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"text" | "audio">("text");
  const [pageContext, setPageContext] = useState<{
    path: string;
    data: PageAssistantContext;
  } | null>(null);
  const baseContext = contextFromPath(pathname, slug);
  const data = pageContext?.path === pathname ? pageContext.data : undefined;
  // Display labels are not model context or an authorization source.
  const { selectionLabel, ...selectionContext } = data ?? {};
  const context: AssistantUIContext = {
    ...baseContext,
    ...selectionContext,
    ...(selectionContext.workflowSelection ? { page: "workflows" as const } : {}),
    ...(baseContext.page === "products" &&
    !baseContext.entityId &&
    data?.selectedEntityIds?.length === 1
      ? { entityType: "product" as const, entityId: data.selectedEntityIds[0] }
      : {}),
  };
  const launch = (prompt?: string) => {
    const native = (window as Window & { ReactNativeWebView?: { postMessage: (value: string) => void } }).ReactNativeWebView;
    if (native && /AgjentiNative\/2\.0/.test(navigator.userAgent)) {
      native.postMessage(JSON.stringify({ type: "assistant", slug, context, prompt }));
      return;
    }
    if (prompt !== undefined) { setText(prompt); setRequestKey(key => key + 1); }
    setMode("text");
    setOpen(true);
  };
  return (
    <AssistantContext.Provider
      value={{
        ...materialDraft,
        setPageContext,
        send: (prompt?: string) => {
          const native = (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView;
          if (prompt !== undefined && (native || !sendRef.current)) launch(prompt);
          else sendRef.current?.(prompt);
        },
        sendRef,
        slug,
        panelWidth,
        setPanelWidth,
        open,
        setOpen,
        text,
        setText,
        mode,
        setMode,
        context,
        selectionLabel,
        modules,
        external,
        name,
        assistantName: defaultPersonalAssistantName,
        launch,
        requestKey,
        userId, userName, historyOpen, setHistoryOpen, resetRef, resumeRef,
      }}
    >
      {children}
    </AssistantContext.Provider>
  );
}
export function usePageAssistantContext(data: PageAssistantContext) {
  const workspace = useAssistantWorkspace();
  const setter = workspace?.setPageContext;
  const path = usePathname();
  const serialized = JSON.stringify(data);
  useEffect(() => {
    setter?.({ path, data: JSON.parse(serialized) });
    return () =>
      setter?.((current) => (current?.path === path ? null : current));
  }, [path, serialized, setter]);
}
export function useCatalogAssistantContext(data: CatalogAssistantContext) { usePageAssistantContext(data); }
/** Server-rendered record details can publish the same existing page context. */
export function AssistantRecordContext(props: Pick<PageAssistantContext, "entityType" | "entityId" | "selectionLabel">) {
  usePageAssistantContext(props);
  return null;
}
export function useWorkflowAssistantContext(selection: NonNullable<AssistantUIContext["workflowSelection"]>, selectionLabel?: string) { usePageAssistantContext({ workflowSelection: selection, selectionLabel }); }
export function AssistantWorkspaceSurface() {
  const pathname = usePathname();
  const w = useAssistantWorkspace();
  if (!w) return null;
  return (
    <BusinessAssistant
      inline={pathname === `/b/${w.slug}/assistant`}
      materialDraft={w}
      userId={w.userId}
      userName={w.userName}
      historyOpen={w.historyOpen}
      onHistoryClose={() => w.setHistoryOpen(false)}
      onHistoryOpen={() => w.setHistoryOpen(true)}
      resetRef={w.resetRef}
      resumeRef={w.resumeRef}
      external={w.external}
      requestKey={w.requestKey}
      sendRef={w.sendRef}
      slug={w.slug}
      agentName={w.assistantName}
      businessName={w.name}
      modules={w.modules}
      open={w.open}
      onOpen={() => w.setOpen(true)}
      onClose={() => w.setOpen(false)}
      text={w.text}
      setText={w.setText}
      mode={w.mode}
      setMode={w.setMode}
      context={w.context}
      selectionLabel={w.selectionLabel}
      panelWidth={w.panelWidth}
      setPanelWidth={w.setPanelWidth}
    />
  );
}
