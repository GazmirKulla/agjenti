import type { AssistantUIContext } from "@/lib/business-assistant/context";
import type { InteractionRead } from "./interaction-adapter";

/**
 * Which changed view (Phase 3 controls) the next Assistant message refers to. The browser only remembers the
 * server's signed query, the dataset and the change it applied; the server verifies all three again and reads the
 * values itself (interaction-view.ts). Rules, deterministic:
 * - only a read that came back (shown, or read and empty) makes a view active; a failed or late answer changes nothing;
 * - the latest applied view wins when several cards were changed;
 * - resetting or removing the card that holds the active view clears it (an older view does not come back);
 * - another conversation or business (scope) never carries a view over.
 */
export type ActiveView = { scope: string; owner: string; view: InteractionRead };
export type ViewEvent =
  | { type: "applied"; scope: string; owner: string; view: InteractionRead }
  | { type: "cleared"; owner: string }
  | { type: "scope"; scope: string };

export function nextActiveView(current: ActiveView | null, event: ViewEvent): ActiveView | null {
  switch (event.type) {
    case "applied": return { scope: event.scope, owner: event.owner, view: event.view };
    case "cleared": return current?.owner === event.owner ? null : current;
    case "scope": return current?.scope === event.scope ? current : null;
  }
}

/** The view to send with a message in this scope, as the server's context expects it (AssistantUIContext.activeView). */
export function viewForRequest(current: ActiveView | null, scope: string): InteractionRead | undefined {
  return current && current.scope === scope ? current.view : undefined;
}

/** The page context sent with a message: the view only when it belongs to this conversation (never stored with it). */
export function withActiveView(context: AssistantUIContext, current: ActiveView | null, scope: string): AssistantUIContext {
  const view = viewForRequest(current, scope);
  return view ? { ...context, activeView: view } : context;
}
