/**
 * Phase 4b: the life of one action a reply offers (a form submitted, a calculation turned into a change), as the
 * panel shows it. Display state only: the server prepares, checks and executes; this follows what it answered.
 *
 *   draft → preparing → prepared → executing → completed | failed | uncertain | expired
 *                    ↘ draft (the server refused the input: its message is shown)
 *   prepared → cancelled | expired (nothing was done)
 *
 * A change to the input after preparing drops the prepared change: the preview no longer describes it, so it cannot
 * be confirmed. Only an outcome the server reported is shown as one; a lost answer is uncertain, never a success.
 */
import type { Preview } from "@/lib/business-assistant/model";

export const ACTION_PHASES = ["draft", "preparing", "prepared", "executing", "completed", "cancelled", "expired", "failed", "uncertain"] as const;
export type ActionPhase = (typeof ACTION_PHASES)[number];
/** What the server says happened after a confirmation. */
export type ActionOutcomeStatus = "completed" | "failed" | "uncertain" | "expired";

export type Prepared = {
  preview: Preview;
  /** The server's signed ticket for exactly this preview: held in memory, never shown, copied or stored. */
  token: string;
  /** When the server's ticket stops being valid (ms since epoch), when it said so. */
  expiresAt?: number;
};
export type ActionState = {
  phase: ActionPhase;
  prepared: Prepared | null;
  /** The server's message for the last refusal or outcome. */
  message: string | null;
  /** A version of the input, so a preview read for an older input is never taken for the current one. */
  revision: number;
};
export type ActionEvent =
  | { type: "edit" }
  | { type: "submit" }
  | { type: "prepared"; revision: number; prepared: Prepared }
  | { type: "refused"; revision: number; message: string }
  | { type: "confirm"; now: number }
  | { type: "cancel" }
  | { type: "expire"; now: number }
  | { type: "outcome"; status: ActionOutcomeStatus; message?: string | null };

export const initialAction: ActionState = { phase: "draft", prepared: null, message: null, revision: 0 };

/** Phases after which nothing more happens here. Failed and expired may be edited and prepared again. */
export const FINAL_PHASES: readonly ActionPhase[] = ["completed", "uncertain"];
const expired = (p: Prepared | null, now: number) => Boolean(p?.expiresAt && p.expiresAt <= now);

export function actionReducer(state: ActionState, event: ActionEvent): ActionState {
  switch (event.type) {
    case "edit":
      // Busy or done: the input is locked. Otherwise the old preview is gone with the old input.
      if (state.phase === "preparing" || state.phase === "executing" || FINAL_PHASES.includes(state.phase)) return state;
      return { phase: "draft", prepared: null, message: null, revision: state.revision + 1 };
    case "submit":
      if (state.phase !== "draft" && state.phase !== "cancelled" && state.phase !== "expired" && state.phase !== "failed") return state;
      return { ...state, phase: "preparing", prepared: null, message: null };
    case "prepared":
      if (state.phase !== "preparing" || event.revision !== state.revision) return state;
      return { ...state, phase: "prepared", prepared: event.prepared };
    case "refused":
      if (state.phase !== "preparing" || event.revision !== state.revision) return state;
      return { ...state, phase: "draft", message: event.message };
    case "confirm":
      if (state.phase !== "prepared" || !state.prepared) return state;
      if (expired(state.prepared, event.now)) return { ...state, phase: "expired", prepared: null, message: null };
      return { ...state, phase: "executing", message: null };
    case "cancel":
      return state.phase === "prepared" ? { ...state, phase: "cancelled", prepared: null, message: null } : state;
    case "expire":
      return state.phase === "prepared" && expired(state.prepared, event.now) ? { ...state, phase: "expired", prepared: null, message: null } : state;
    case "outcome":
      if (state.phase !== "executing") return state;
      return { ...state, phase: event.status, prepared: null, message: event.message ?? null };
  }
}

/** The owner's text for phases that end without the change (shared with Aktiviteti's proposals). */
export const OUTCOME_TEXT = {
  cancelled: "E anulove; nuk u bë asgjë.",
  expired: "Skadoi pa vendim; nuk u bë asgjë.",
  failed: "Nuk u krye. Asgjë nuk ndryshoi.",
  uncertain: "Nuk dihet nëse u krye: kontrolloje te faqja përkatëse para se ta provosh sërish.",
} as const;
export const PHASE_LABEL: Record<ActionPhase, string> = {
  draft: "Draft", preparing: "Po përgatitet", prepared: "Pret konfirmimin", executing: "Po zbatohet",
  completed: "U krye", cancelled: "U anulua", expired: "Skadoi", failed: "Nuk u krye", uncertain: "E pasigurt",
};
