import { readOrderNumber } from "./number";
import { recordExternalOrderNumber } from "@/lib/orders/external-status";
import { CapabilityEnforcementError, requireRuntimeModules } from "@/lib/capabilities/enforcement";
import { submitExternalOrder } from "@/lib/integrations/zana";
import { localFieldDetail, readBack, refusedField, signFiles, websiteTotals, type WebsiteTotals } from "./dispatch";
import type { RejectionDetail } from "./dispatch-detail";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isIsolatedExecution, refuseIsolatedEffect, assertBusinessEffectAllowed } from "@/lib/runtime/execution-context";
import type { Snapshot } from "@/lib/orchestration/contracts";
import { agentOrderFiles } from "./agent-photos";

export type SubmissionReceipt = {
  orderId: string;
  orderNumber?: number | null;
  attemptId: string;
  status: "pending_reconciliation" | "accepted" | "rejected" | "local_only";
  externalOrderId?: string | null;
  dispatch: boolean;
  payload?: Record<string, unknown>;
  /** Why the order stayed here (unmapped_product, missing_field…) or the website's refusal code. */
  reason?: string;
} & RejectionDetail & WebsiteTotals;
export class OrderSubmissionError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 409) { super(message); }
}
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const errors: Record<string, [string, number]> = {
  unauthorized: ["Nuk ke më akses në këtë biznes.", 403],
  conversation_unavailable: ["Biseda nuk u gjet në këtë biznes.", 404],
  module_disabled: ["Moduli i porosive ose produkteve është çaktivizuar.", 403],
  stale_state: ["Biseda ndryshoi gjatë dërgimit. Rifresko dhe kontrollo konfirmimin.", 409],
  confirmation_required: ["Porosia kërkon një konfirmim të ri nga klienti.", 400],
  confirmation_conflict: ["Ky konfirmim nuk përputhet me porosinë e ruajtur.", 409],
  commercial_terms_changed: ["Çmimi ose monedha ndryshoi. Klienti duhet ta rikonfirmojë porosinë.", 409],
  product_changed: ["Produkti ndryshoi. Klienti duhet ta rikonfirmojë porosinë.", 409],
  product_unavailable: ["Produkti nuk është aktiv në këtë biznes.", 400],
  product_information_only: ["Ky produkt nuk shitet në bisedë: Agjenti nuk merr porosi për të. Porosinë mund ta regjistrojë stafi.", 409],
  price_on_request: ["Produkti nuk ka një çmim të caktuar (nga–deri ose sipas kërkesës). Stafi duhet t’i japë klientit çmimin.", 409],
  variant_required: ["Klienti duhet të zgjedhë një nga variantet e produktit.", 400],
  invalid_product_option: ["Zgjedhja e klientit nuk është më mes vlerave të produktit. Klienti duhet ta rikonfirmojë porosinë.", 409],
  workflow_not_ready: ["Produkti është në katalog, por workflow-i i porosisë nuk u verifikua. Kontakto stafin.", 409],
  customer_unavailable: ["Klienti nuk i përket këtij biznesi.", 403],
  unsupported_order_scope: ["Dërgimi mbështet vetëm një produkt me sasi 1. Kjo kërkesë duhet shqyrtuar nga stafi.", 400],
  invalid_order_scope: ["Fotot e zgjedhura nuk i përkasin kësaj porosie. Zgjidhi përsëri.", 400],
  invalid_selection: ["Fotot e zgjedhura nuk i përkasin kësaj bisede ose nuk janë fusha foto e produktit. Zgjidhi përsëri.", 400],
  submission_unavailable: ["Porosia nuk u gjet në këtë bisedë.", 404],
  result_conflict: ["Rezultati i porosisë është regjistruar tashmë. Rifresko gjendjen.", 409],
  submission_in_flight: ["Dërgimi mund të jetë ende në proces. Prit të paktën një minutë para pajtimit manual.", 409],
  files_per_item_unsupported: ["Kjo porosi ka disa artikuj: dërgohen fotot që klienti i dha secilit artikull. Konfirmoje pa zgjedhur foto.", 400],
};
function fail(code: string): never {
  const [message, status] = errors[code] ?? ["Ruajtja nuk u verifikua. Rifresko porositë ose riprovo të njëjtën kërkesë; mos krijo një konfirmim tjetër.", 503];
  throw new OrderSubmissionError(code in errors ? code : "persistence_unverified", message, status);
}
function isReceipt(value: unknown): value is SubmissionReceipt {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<SubmissionReceipt>;
  return typeof r.orderId === "string" && !!r.orderId && typeof r.attemptId === "string" && !!r.attemptId
    && ["pending_reconciliation", "accepted", "rejected", "local_only"].includes(r.status ?? "")
    && typeof r.dispatch === "boolean"
    && (!r.dispatch || r.status === "pending_reconciliation" && !!r.payload && typeof r.payload === "object" && !Array.isArray(r.payload));
}

/** Server-owned state only: the POST body cannot supply prices, product IDs or intent keys. */
/** The photos staff chose, per photo field: storage paths of order-files. The database checks each one. */
export type ChosenFiles = Record<string, string[]>;
/** Shape only, from the request body; null when absent, false when malformed. */
export function readChosenFiles(raw: unknown): ChosenFiles | null | false {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return false;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 10) return false;
  for (const [key, paths] of entries)
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || !Array.isArray(paths) || paths.length > 10 || paths.some((p) => typeof p !== "string" || p.length > 300)) return false;
  return Object.fromEntries(entries) as ChosenFiles;
}

/** The photos staff chose for each item of an order of several items, by the item's instance. Shape only. */
export type ChosenItemFiles = Record<string, ChosenFiles>;
export function readChosenItemFiles(raw: unknown): ChosenItemFiles | null | false {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return false;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 10) return false;
  const read: ChosenItemFiles = {};
  for (const [id, files] of entries) {
    const chosen = readChosenFiles(files);
    if (!uuid.test(id) || chosen === false) return false;
    if (chosen && Object.keys(chosen).length) read[id] = chosen;
  }
  return read;
}

export async function submitConfirmedOrder(input: { businessId: string; conversationId: string; userId: string; expectedRevision?: number; actionId?: string; files?: ChosenFiles | null; itemFiles?: ChosenItemFiles | null }): Promise<SubmissionReceipt> {
  const receipt = await submitOrder(input);
  return { ...receipt, orderNumber: await readOrderNumber(input.businessId, receipt.orderId) };
}
async function submitOrder(input: {businessId: string; conversationId: string; userId: string; expectedRevision?: number; actionId?: string; files?: ChosenFiles | null; itemFiles?: ChosenItemFiles | null}): Promise<SubmissionReceipt> {
  assertBusinessEffectAllowed("order.create");
  if (isIsolatedExecution()) refuseIsolatedEffect("order.create");
  const db = createServiceSupabase();
  const { businessId, conversationId, userId } = input;
  await requireRuntimeModules(businessId, ["orders", "products"]);
  const { data: conversation, error: conversationError } = await db.from("conversations").select("id")
    .eq("id", conversationId).eq("business_id", businessId).maybeSingle();
  if (conversationError) fail("read_failed");
  if (!conversation) fail("conversation_unavailable");
  const { data: row, error: stateError } = await db.from("conversation_states").select("collected,revision,cart,status")
    .eq("conversation_id", conversationId).eq("business_id", businessId).maybeSingle();
  if (stateError) fail("read_failed");
  if (input.expectedRevision !== undefined && row?.revision !== input.expectedRevision) fail("stale_state");
  if (row?.collected?.schemaVersion === 4 && row.status !== "cancelled" && Number.isInteger(row.revision)) {
    if (!userId) fail("confirmation_required"); // Runtime submissions require the claimed queue lease, through the domain adapter.
    const snapshot = row.collected as Snapshot;
    if (snapshot.businessId !== businessId || snapshot.conversationId !== conversationId || snapshot.mode !== "live") fail("confirmation_required");
    const actions = Object.values(snapshot.instances).flatMap(i => i.action?.tool === "order.create" ? [i.action] : []);
    const pending = actions.filter(a => a.output?.submissionStatus === "awaiting_staff");
    const eligible = input.actionId ? actions.filter(a => a.id === input.actionId) : pending.length ? pending : actions;
    if (eligible.length !== 1 || !uuid.test(eligible[0].id)) fail("confirmation_required");
    // Without a choice of their own, staff send the photos the customer gave to the order's photo questions.
    // An order of several items (the basket's lines) carries each item's photos under that item.
    const owner = Object.values(snapshot.instances).find(i => i.action?.id === eligible[0].id);
    const lineItems = lineInstances(eligible[0].input?.lines);
    // The panel always sends its selection; an empty one is no choice of staff's own.
    let files: Record<string, unknown> | null = input.files && Object.keys(input.files).length ? input.files : null;
    if (lineItems) {
      // Staff choose per item (itemFiles); one flat choice fits only an order of one item.
      const chosen: ChosenItemFiles = { ...(input.itemFiles ?? {}) };
      if (files && lineItems.length !== 1) fail("files_per_item_unsupported");
      if (files) chosen[lineItems[0]] = files as ChosenFiles;
      if (Object.keys(chosen).some(id => !lineItems.includes(id))) fail("invalid_order_scope");
      files = null;
      for (const id of lineItems) {
        // An item staff chose photos for sends those; any other item sends what the customer gave it.
        if (chosen[id]) { files = { ...(files ?? {}), [id]: chosen[id] }; continue; }
        const item = snapshot.instances[id];
        const photos = item ? await agentOrderFiles(businessId, conversationId, item).catch(() => null) : { files: null };
        if (photos && "files" in photos && photos.files) files = { ...(files ?? {}), [id]: photos.files };
      }
    } else if (!files) {
      const photos = owner ? await agentOrderFiles(businessId, conversationId, owner).catch(() => null) : { files: null };
      if (photos && "files" in photos) files = photos.files;
    }
    const { data, error } = await db.rpc("submit_process_order", { p_business: businessId, p_conversation: conversationId, p_revision: row.revision,
      p_action: eligible[0].id, p_user: userId, p_job: null, p_token: null, p_files: files });
    if (error || !isReceipt(data)) fail(error?.message ?? "write_failed");
    return settleReceipt(businessId, userId, data);
  }
  fail("confirmation_required");
}

/** The item instances of a basket order (its lines), or null for an order of one product. */
function lineInstances(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  try {
    const lines = JSON.parse(value);
    return Array.isArray(lines) ? lines.flatMap(line => typeof line?.instanceId === "string" ? [line.instanceId] : []) : [];
  } catch { return []; }
}

async function settleReceipt(businessId: string, userId: string | null, receipt: SubmissionReceipt): Promise<SubmissionReceipt> {
  const db = createServiceSupabase();

  if (!receipt.dispatch) {
    // Kept here because something the website needs is missing: name it in the owner's words.
    if (receipt.status === "local_only" && typeof receipt.field === "string")
      return { ...receipt, ...await localFieldDetail(businessId, receipt.orderId, receipt.field, receipt.line).catch(() => ({})) };
    return receipt;
  }
  if (userId === null) fail("unexpected_dispatch");
  // PENDING_RECONCILIATION was persisted before permission to send was returned.
  // Crash, response loss or concurrent replay cannot acquire permission again.
  const unverified = (reason: string): SubmissionReceipt => ({ ...receipt, dispatch: false, payload: undefined, status: "pending_reconciliation", reason });
  const payload = await signFiles(receipt.payload!).catch(() => null);
  if (!payload) return unverified("files_unavailable");
  let result;
  try {
    result = await submitExternalOrder({ businessId, attemptId: receipt.attemptId, payload });
  } catch {
    return unverified("dispatch_unverified");
  }
  // The orders URL was checked when permission was granted; removed since then, nothing was sent.
  if (result.status === "local_only") return unverified("integration_removed");
  const finished = await db.rpc("finish_order_submission", { p_business: businessId, p_order: receipt.orderId,
    p_attempt: receipt.attemptId, p_status: result.status, p_external: result.orderId ?? null }).then(value => value, () => null);
  // An accepted response is not reported as successful until persisted.
  if (!isReceipt(finished?.data) || finished?.error || finished.data.dispatch
      || finished.data.orderId !== receipt.orderId || finished.data.attemptId !== receipt.attemptId)
    return unverified("result_unrecorded");
  // The website's own number for the order, shown next to Agjenti's (the order stands without it).
  if (result.status === "accepted" && result.orderId && result.orderNumber !== undefined)
    await recordExternalOrderNumber(db, businessId, result.orderId, result.orderNumber).catch(() => false);
  // The order as the website keeps it (its delivery country among the rest), read once in the background.
  if (result.status === "accepted" && result.orderId) readBack(businessId, result.orderId);
  const detail = result.status === "rejected" && result.field ? await refusedField(businessId, payload, result.code, result.field, result.item).catch(() => ({})) : {};
  return { ...finished.data, ...(result.code ? { reason: result.code } : {}), ...detail, ...websiteTotals(result, payload) };
}

/** Manual, evidence-backed reconciliation, not a retry endpoint. */
export async function reconcileOrder(input: { businessId: string; conversationId: string; userId: string; body: unknown }): Promise<SubmissionReceipt> {
  const body = input.body as { orderId?: unknown; status?: unknown; externalOrderId?: unknown; evidence?: unknown } | null;
  if (!body || typeof body.orderId !== "string" || !uuid.test(body.orderId) || !["accepted", "rejected"].includes(String(body.status))
    || typeof body.evidence !== "string" || body.evidence.trim().length < 12 || body.evidence.length > 1000
    || (body.externalOrderId !== undefined && (typeof body.externalOrderId !== "string" || body.externalOrderId.length > 200))
    || (body.status === "accepted" && !(body.externalOrderId as string | undefined)?.trim()))
    throw new OrderSubmissionError("reconciliation_evidence_required", "Jep rezultatin e verifikuar, referencën e jashtme dhe provën e kontrollit nga stafi.", 400);
  // Reconciliation remains possible after module deactivation: it sends nothing.
  const { data, error } = await createServiceSupabase().rpc("reconcile_order_submission", {
    p_business: input.businessId, p_user: input.userId, p_conversation: input.conversationId, p_order: body.orderId,
    p_status: body.status, p_external: (body.externalOrderId as string | undefined)?.trim() ?? null, p_evidence: body.evidence.trim(),
  });
  if (error || !isReceipt(data) || data.dispatch || data.orderId !== body.orderId) fail(error?.message ?? "write_failed");
  return { ...data, orderNumber: await readOrderNumber(input.businessId, data.orderId) };
}
export function submissionError(error: unknown) {
  if (error instanceof OrderSubmissionError) return { status: error.status, body: { error: error.message, code: error.code } };
  if (error instanceof CapabilityEnforcementError) return { status: 403, body: { error: error.message, code: error.code } };
  return { status: 503, body: { error: "Rezultati nuk u verifikua. Kontrollo listën e porosive para një konfirmimi të ri.", code: "submission_unverified" } };
}
/** "mungon «Fotoja»" / "«Ngjyra» nuk pranohet", from the field Agjenti or the website named. */
function fieldText(receipt: SubmissionReceipt): string {
  if (!receipt.field) return "";
  const label = `«${receipt.fieldLabel ?? receipt.field}»`;
  const what = receipt.reason?.startsWith("missing_") ? `mungon ${label}` : `${label} nuk pranohet`;
  return receipt.line && receipt.line > 1 ? `artikulli ${receipt.line}: ${what}` : what;
}
/** Why an order stayed here instead of going to the website, for the person who confirmed it. */
export function localOrderNotice(receipt: SubmissionReceipt): string | undefined {
  if (receipt.status !== "local_only" || !receipt.reason) return undefined;
  const why = fieldText(receipt) || (["unmapped_product", "not_synced", "unmapped_variant"].includes(receipt.reason)
    ? "produkti nuk është i lidhur ose i rifreskuar nga webi" : "zgjedhjet nuk përputhen me katalogun e webit");
  return `Porosia u ruajt këtu, por nuk u dërgua te webi: ${why}.`;
}
export function submissionResponse(receipt: SubmissionReceipt) {
  const status = receipt.status === "pending_reconciliation" ? 202 : receipt.status === "rejected" ? 502 : 200;
  return { status, body: { ok: status === 200, orderId: receipt.orderId, orderNumber: receipt.orderNumber, externalOrderId: receipt.externalOrderId,
    submissionStatus: receipt.status, submissionId: receipt.attemptId, localOrderCreated: true,
    ...(receipt.reason ? { reason: receipt.reason } : {}), ...(receipt.field ? { field: receipt.field } : {}),
    ...(receipt.fieldLabel ? { fieldLabel: receipt.fieldLabel } : {}), ...(receipt.line ? { line: receipt.line } : {}),
    ...(receipt.websiteTotal !== undefined ? { websiteTotal: receipt.websiteTotal } : {}), ...(receipt.shipping !== undefined ? { shipping: receipt.shipping } : {}),
    ...(receipt.currency ? { currency: receipt.currency } : {}),
    ...(status === 202 ? { error: "Porosia është ruajtur, por dërgimi nuk është verifikuar. Kërkohet kontroll nga stafi; mos e ridërgo." }
      : status === 502 ? { error: `Sistemi i jashtëm e refuzoi porosinë${fieldText(receipt) ? `: ${fieldText(receipt)}` : ""}. Retry nuk e ridërgon.` } : {}),
    ...(localOrderNotice(receipt) ? { notice: localOrderNotice(receipt) } : {}),
  } };
}
