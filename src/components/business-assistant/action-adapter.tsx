"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ActionOutcomeStatus, Prepared } from "@/lib/presentation/action-lifecycle";

/**
 * Phase 4b: what an action a reply offers may do, and where. The renderer never computes a business figure, never
 * validates an operation's input and never executes one: it asks through this adapter.
 *
 * - calculate: the shared calculation registry (lib/calculations, the CLI side of Phase 4b): the same pure functions
 *   the server's reader uses. Absent: the calculator shows the server's values and its inputs stay fixed.
 * - prepare: the server prepares a registered operation (its own validation and preview, a signed ticket). Nothing
 *   changes. A refusal comes back as the server's message.
 * - confirm: executes exactly the prepared ticket and reports the server's outcome. A lost answer is "uncertain".
 *
 * In the Assistant panel the adapter is the conversation's own prepare/confirm path; the presentation lab swaps in a
 * synthetic one (clearly labelled there). Without a provider, or for a reply that is not the live one (history, a
 * reload), every action is shown read-only: nothing on it can prepare or confirm.
 */
export type CalculationResult = { outputs: Record<string, number | null> } | { error: string };
export type CalculationRun = (calculator: string, values: Record<string, number>) => CalculationResult;
export type PrepareRequest =
  | { kind: "form"; operation: string; input: Record<string, unknown> }
  /** The server computes the result again from its own descriptor of this dataset and these inputs: never the client's number. */
  | { kind: "calculation"; operation: string; dataset: string; values: Record<string, number> };
export type PrepareResult = { ok: true; prepared: Prepared } | { ok: false; message: string };
export type ConfirmResult = { status: ActionOutcomeStatus; message?: string | null };
export type ActionAdapter = {
  calculate?: CalculationRun;
  prepare?: (slug: string, request: PrepareRequest) => Promise<PrepareResult>;
  confirm?: (slug: string, prepared: Prepared) => Promise<ConfirmResult>;
};

const Context = createContext<{ slug: string; adapter: ActionAdapter; live: boolean }>({ slug: "", adapter: {}, live: false });
/** live: this reply is the current one in this page (not read back from history), so its actions may run. */
export function ActionProvider({ slug, adapter, live, children }: { slug: string; adapter: ActionAdapter; live: boolean; children: ReactNode }) {
  return <Context.Provider value={{ slug, adapter, live }}>{children}</Context.Provider>;
}
export const useActions = () => useContext(Context);
