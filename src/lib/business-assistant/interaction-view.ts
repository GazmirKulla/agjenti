import { interactionsOn, verifyQuery } from "./interaction-descriptor";
import { applyQueryChange, InteractionView } from "./interaction-change";
import { readerArgs, trackQuietly } from "./readers";
import { surfacesOn } from "./report-surface";

/**
 * A view of a stored reply as the owner changed it (Phase 3 controls): the server's signed query, the dataset it belongs
 * to and the allowed change the browser applied. The browser's copy is untrusted: it is accepted only as a query this
 * server signed for this business and dataset, changed only through the fixed choices, and checked by the analytics
 * contract. Values never come from the browser; whoever uses the view reads them again.
 */
export { InteractionView };

export type CheckedView = { ok: true; args: Record<string, unknown> }
  | { ok: false; point: "off" | "denied" | "invalid"; reason: string };

/** The same checks, in the same order, as the interaction route (after its session and membership checks). */
export async function checkInteractionView(businessId: string, view: InteractionView): Promise<CheckedView> {
  if (!interactionsOn()) return { ok: false, point: "off", reason: "interactions" };
  // The query must be one this server stored for this business and dataset; a copied or edited one is refused.
  if (!verifyQuery(businessId, view.dataset, view.query)) return { ok: false, point: "denied", reason: "signature" };
  if (!await surfacesOn(businessId)) return { ok: false, point: "off", reason: "assistant_surfaces" };
  const args = applyQueryChange(view.query.args, view.change);
  const checked = readerArgs("analytics", Object.fromEntries(Object.entries({ kind: "analytics", ...args }).map(([k, v]) => [k, String(v)])));
  if (!checked.ok) return { ok: false, point: "invalid", reason: `contract:${checked.field}` };
  return { ok: true, args: checked.args as Record<string, unknown> };
}

/**
 * The view for the next Assistant message: verified as the interaction route verifies it, then only its checked
 * analytics arguments, so a follow-up ("compared with the period before?") refers to what the owner sees. No value
 * from the browser; the planner reads again if it needs a number. A view that fails a check is left out (tracked) and
 * the message goes on as if none was sent.
 */
export async function activeViewContext(businessId: string, view: InteractionView): Promise<Record<string, unknown> | null> {
  const checked = await checkInteractionView(businessId, view).catch((): CheckedView => ({ ok: false, point: "invalid", reason: "view_unreadable" }));
  void trackQuietly([{ businessId, capability: "assistant.interaction", mode: "live", point: checked.ok ? "view" : checked.point,
    ...(checked.ok ? {} : { reason: `view:${checked.reason}`.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) }) }]);
  if (!checked.ok) return null;
  return { reader: "analytics", args: checked.args,
    note: "The owner changed an earlier answer's view to these analytics arguments and is looking at it now; the stored answer did not change. A follow-up that refers to what is shown (it, this, the period before, more rows) means this view: read analytics with these arguments plus the change asked. The view holds no values here; never state a number from it without reading." };
}

/**
 * The same verified view as the latest event of the conversation the planner reads: one fixed server line after the
 * history, with the checked arguments only. Given only as a field, the view lost to the earlier answer, which reaches the
 * planner through the history and the recovered plan (live at Zana Store, 2026-12-12). Never stored or shown.
 */
export function viewNotice(view: Record<string, unknown>): { role: "assistant"; content: string } {
  return { role: "assistant", content: `Njoftim i panelit (jo mesazh i pronarit, pa vlera): pronari ndryshoi pamjen e përgjigjes së mësipërme dhe tani sheh ${String(view.reader)} me ${JSON.stringify(view.args)}; kjo zëvendëson argumentet e asaj përgjigjeje.` };
}

