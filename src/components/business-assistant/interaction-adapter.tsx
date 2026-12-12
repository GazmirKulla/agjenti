"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { QueryChange } from "@/lib/business-assistant/interaction-change";
import type { Dataset, QueryDescriptor } from "@/lib/presentation/protocol";

/**
 * How a control reads its dataset again (Phase 3). In the Assistant it is the read-only interaction route; the
 * presentation lab swaps in a synthetic adapter (clearly labelled there). The answer is data to show, never stored.
 */
export type InteractionRead = { dataset: string; query: QueryDescriptor; change: QueryChange };
export type InteractionResult = { status: string; complete?: boolean; reason?: string; datasets: Dataset[] };
export type InteractionAdapter = (slug: string, read: InteractionRead, signal: AbortSignal) => Promise<InteractionResult>;

export const routeAdapter: InteractionAdapter = async (slug, read, signal) => {
  const response = await fetch(`/api/business-assistant/interaction?slug=${encodeURIComponent(slug)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(read), signal, cache: "no-store",
  });
  const body = await response.json().catch(() => null) as (InteractionResult & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error ?? "Nuk u lexua. Provo përsëri.");
  return body;
};

const Context = createContext<{ slug: string; adapter: InteractionAdapter }>({ slug: "", adapter: routeAdapter });
/** Without an adapter of its own it keeps the one around it (the lab's synthetic one), else the route. */
export function InteractionProvider({ slug, adapter, children }: { slug: string; adapter?: InteractionAdapter; children: ReactNode }) {
  const parent = useContext(Context);
  return <Context.Provider value={{ slug, adapter: adapter ?? parent.adapter }}>{children}</Context.Provider>;
}
export const useInteraction = () => useContext(Context);

/**
 * Where a changed view is reported for the next message (active-view.ts). The Assistant panel provides it for its
 * conversation; elsewhere (the lab, Home) there is none and nothing is reported.
 */
/** Phase 4b: a calculation changed in the live reply: its signed calculation and the owner's editable inputs. */
export type CalculationRead = { dataset: string; calculation: Record<string, unknown>; inputs: Record<string, number | null> };
export type ViewRead = InteractionRead | CalculationRead;
export type ViewReport = (event: { type: "applied"; owner: string; view: ViewRead } | { type: "cleared"; owner: string }) => void;
const ViewContext = createContext<ViewReport | null>(null);
export function ViewReporter({ report, children }: { report: ViewReport; children: ReactNode }) {
  return <ViewContext.Provider value={report}>{children}</ViewContext.Provider>;
}
export const useViewReport = () => useContext(ViewContext);

/** Only the newest request counts: each call returns a check that stays true until a newer request starts. */
export function latestOnly() {
  let newest = 0;
  return { start: () => { const mine = ++newest; return () => mine === newest; }, cancel: () => { newest++; } };
}
