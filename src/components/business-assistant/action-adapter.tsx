"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ActionOutcomeStatus, Prepared } from "@/lib/presentation/action-lifecycle";
import { calculate, CALCULATOR_SPECS, isCalculator } from "@/lib/calculations";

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
export type CalculationRun = (calculator: string, values: Record<string, number | null>) => CalculationResult;
export type PrepareRequest =
  | { kind: "form"; operation: string; input: Record<string, unknown> }
  /** The server computes the result again from its own descriptor of this dataset and these inputs: never the client's number. */
  | { kind: "calculation"; operation: string; dataset: string; values: Record<string, number | null> };
export type PrepareResult = { ok: true; prepared: Prepared } | { ok: false; message: string };
export type ConfirmResult = { status: ActionOutcomeStatus; message?: string | null };
export type ActionAdapter = {
  calculate?: CalculationRun;
  /** The server's signed calculations of the live reply by dataset id (opaque here; never stored or copied). */
  calculations?: Record<string, Record<string, unknown>>;
  prepare?: (slug: string, request: PrepareRequest) => Promise<PrepareResult>;
  confirm?: (slug: string, prepared: Prepared) => Promise<ConfirmResult>;
};

const Context = createContext<{ slug: string; adapter: ActionAdapter; live: boolean }>({ slug: "", adapter: {}, live: false });
/** live: this reply is the current one in this page (not read back from history), so its actions may run. */
export function ActionProvider({ slug, adapter, live, children }: { slug: string; adapter: ActionAdapter; live: boolean; children: ReactNode }) {
  return <Context.Provider value={{ slug, adapter, live }}>{children}</Context.Provider>;
}
export const useActions = () => useContext(Context);

/** The shared calculation registry (lib/calculations): the same functions the server's reader and route use. */
export const registryCalculate: CalculationRun = (calculator, values) => {
  if (!isCalculator(calculator)) return { error: "Kjo llogaritje nuk njihet." };
  const result = calculate(calculator, values);
  if (result.ok) return { outputs: result.outputs };
  const label = (CALCULATOR_SPECS[calculator].inputs as Record<string, { label: string }>)[result.field]?.label ?? result.field;
  return { error: result.error === "missing_input" ? `Plotëso “${label}”.` : `Vlera e “${label}” nuk është e vlefshme.` };
};

/**
 * The Assistant's prepare-only route (api/business-assistant/operation): the server checks the signed form or
 * calculation, recomputes, validates with the operation's own writer and answers a preview and a ticket. Nothing changes.
 */
export async function prepareOperation(slug: string, body: Record<string, unknown>): Promise<PrepareResult> {
  try {
    const response = await fetch(`/api/business-assistant/operation?slug=${encodeURIComponent(slug)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const data = await response.json().catch(() => null) as { status?: string; preview?: Prepared["preview"]; token?: string; expiresAt?: string; error?: string } | null;
    if (response.ok && data?.status === "prepared" && data.preview && data.token) {
      const at = data.expiresAt ? Date.parse(data.expiresAt) : NaN;
      return { ok: true, prepared: { preview: data.preview, token: data.token, ...(Number.isFinite(at) ? { expiresAt: at } : {}) } };
    }
    return { ok: false, message: data?.error ?? "Ndryshimi nuk u përgatit. Asgjë nuk ndryshoi; provo përsëri." };
  } catch {
    return { ok: false, message: "Lidhja dështoi. Asgjë nuk ndryshoi; provo përsëri." };
  }
}
