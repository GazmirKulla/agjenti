import { interactionsOn, verifyDescriptor, verifyQuery } from "./interaction-descriptor";
import { applyQueryChange, InteractionView, type ActiveViewInput, type CalculationView } from "./interaction-change";
import { calculate, isCalculator } from "@/lib/calculations";
import type { CalculationDescriptor } from "./calculation-reader";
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
export async function activeViewContext(businessId: string, view: ActiveViewInput): Promise<Record<string, unknown> | null> {
  if ("calculation" in view) return calculationViewContext(businessId, view);
  const checked = await checkInteractionView(businessId, view).catch((): CheckedView => ({ ok: false, point: "invalid", reason: "view_unreadable" }));
  void trackQuietly([{ businessId, capability: "assistant.interaction", mode: "live", point: checked.ok ? "view" : checked.point,
    ...(checked.ok ? {} : { reason: `view:${checked.reason}`.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) }) }]);
  if (!checked.ok) return null;
  return { reader: "analytics", args: checked.args,
    note: "The owner changed an earlier answer's view to these analytics arguments and is looking at it now; the stored answer did not change. A follow-up that refers to what is shown (it, this, the period before, more rows) means this view: read analytics with these arguments plus the change asked. The view holds no values here; never state a number from it without reading." };
}

/**
 * Phase 4b: a calculation the owner changed in the live reply. Accepted only as a calculation this server signed for
 * this business, with values only for its editable (hypothetical) inputs; the result is recomputed here with the shared
 * calculators. It tells the planner what the owner now sees ("apply this" means these values); it authorizes nothing:
 * any change still goes through a prepared operation, its preview and the owner's confirmation.
 */
export async function checkCalculationView(businessId: string, view: CalculationView): Promise<{ ok: true; context: Record<string, unknown> } | { ok: false; point: "off" | "denied" | "invalid"; reason: string }> {
  if (!interactionsOn()) return { ok: false, point: "off", reason: "interactions" };
  if (!verifyDescriptor("calculation", businessId, view.calculation)) return { ok: false, point: "denied", reason: "signature" };
  if (!await surfacesOn(businessId)) return { ok: false, point: "off", reason: "assistant_surfaces" };
  const d = view.calculation as unknown as CalculationDescriptor;
  if (!isCalculator(d.calculator) || !d.inputs || typeof d.inputs !== "object") return { ok: false, point: "invalid", reason: "calculator" };
  const values: Record<string, number | null> = Object.fromEntries(Object.entries(d.inputs).map(([k, i]) => [k, i.value]));
  for (const [key, value] of Object.entries(view.inputs)) {
    if (!d.inputs[key]?.editable) return { ok: false, point: "invalid", reason: `input:${key}` };
    values[key] = value;
  }
  const result = calculate(d.calculator, values);
  return { ok: true, context: { reader: "calculation", calculator: d.calculator, currency: d.currency,
    inputs: Object.fromEntries(Object.entries(d.inputs).map(([k, i]) => [k, { value: values[k], source: k in view.inputs && view.inputs[k] !== i.value ? "hypothetical" : i.source }])),
    ...(result.ok ? { outputs: result.outputs } : { missing: result.field }),
    ...(d.apply ? { canApply: "the discounted price can be prepared as a product.edit for the owner to review and confirm" } : {}) } };
}
async function calculationViewContext(businessId: string, view: CalculationView): Promise<Record<string, unknown> | null> {
  const checked = await checkCalculationView(businessId, view).catch(() => ({ ok: false as const, point: "invalid" as const, reason: "view_unreadable" }));
  void trackQuietly([{ businessId, capability: "assistant.interaction", mode: "live", point: checked.ok ? "view" : checked.point,
    ...(checked.ok ? {} : { reason: `calculation:${checked.reason}`.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80) }) }]);
  return checked.ok ? checked.context : null;
}

/**
 * The same verified view as the latest event of the conversation the planner reads: one fixed server line after the
 * history, with the checked arguments only. Given only as a field, the view lost to the earlier answer, which reaches the
 * planner through the history and the recovered plan (live at Zana Store, 2026-12-12). Never stored or shown.
 */
export function viewNotice(view: Record<string, unknown>): { role: "assistant"; content: string } {
  if (view.reader === "calculation") return { role: "assistant", content: `Njoftim i panelit (jo mesazh i pronarit): pronari ndryshoi llogaritjen e përgjigjes së mësipërme dhe tani sheh ${JSON.stringify({ calculator: view.calculator, currency: view.currency, inputs: view.inputs, outputs: view.outputs ?? null })}; vlerat e ndryshuara janë hipotetike dhe rezultati u rillogarit nga serveri. Kjo zëvendëson vlerat e asaj përgjigjeje; asgjë nuk është ndryshuar.` };
  return { role: "assistant", content: `Njoftim i panelit (jo mesazh i pronarit, pa vlera): pronari ndryshoi pamjen e përgjigjes së mësipërme dhe tani sheh ${String(view.reader)} me ${JSON.stringify(view.args)}; kjo zëvendëson argumentet e asaj përgjigjeje.` };
}

