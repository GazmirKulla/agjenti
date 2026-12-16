import { fromWebsite, readFulfillmentConfig, readFulfillmentRevision, readOrdersWebsite } from "@/lib/fulfillment/config";
import type { Fact, ReaderOutput } from "./readers";

/**
 * The fulfillment reader: the business's delivery and payment as stored now (Porositë → Cilësimet → Dorëzimi dhe
 * pagesa), so a fulfillment.manage proposal starts from it. Only configuration: no order, customer or credential.
 *
 * The first fact is the index the proposal needs: the revision (base_revision), who manages it, and every method and
 * payment with its id. It is small, so the evidence budget keeps it even when the details do not fit. Each method's
 * details, and the payments', follow as their own facts with their stored values whole (the database bounds them),
 * never shortened: a shortened value copied back into a change would overwrite the stored one. A detail left out by the
 * budget makes the result incomplete, never the revision missing. Without the revision (its migration not applied) the
 * reader reports unavailable: a proposal could not be checked.
 */
export async function readFulfillmentFacts(scope: { businessId: string; slug: string }): Promise<ReaderOutput> {
  const [config, website, revision] = await Promise.all([readFulfillmentConfig(scope.businessId), readOrdersWebsite(scope.businessId),
    readFulfillmentRevision(scope.businessId).catch(() => null)]);
  if (revision === null) return { status: "unavailable", complete: false, reason: "fulfillment_revision_unavailable", facts: [] };
  const managedBy = website || fromWebsite(config) ? "website" : "agjenti";
  const cite = { type: "settings" as const, id: "fulfillment", label: "Dorëzimi dhe pagesa", href: `/b/${encodeURIComponent(scope.slug)}/orders/settings` };
  const fact = (values: Record<string, unknown>): Fact => ({ class: "verified", standing: "current", at: null, cite, values });
  const index = fact({ managedBy, ...(website ? { ordersWebsite: website } : {}), revision, ...(config.origin ? { origin: config.origin } : {}),
    methods: config.methods.map(m => ({ id: m.id, kind: m.kind, label: m.label, active: m.isActive })),
    payments: config.payments.map(p => ({ id: p.id, kind: p.kind, label: p.label, active: p.isActive })),
    details: "Each method's fees, zones, fields and payments, and the payments' instructions, follow as their own facts." });
  const methods = config.methods.map(m => fact({ method: m.id, label: m.label, feeMode: m.feeMode, flatFee: m.flatFee, freeAbove: m.freeAbove,
    feeCurrency: m.feeCurrency ?? "ALL", ...(m.otherFees ? { otherFees: m.otherFees } : {}), eta: m.eta, notes: m.notes,
    customerFields: m.customerFields, paymentIds: m.paymentIds,
    zones: m.zones.map(z => ({ id: z.id, ...(z.area ? { area: z.area } : { label: z.label }), fee: z.fee, ...(z.isFallback ? { isFallback: true } : {}),
      ...(z.eta ? { eta: z.eta } : {}), ...(z.otherFees ? { otherFees: z.otherFees } : {}) })) }));
  const payments = config.payments.length ? [fact({ payments: config.payments.map(p => ({ id: p.id, instructions: p.instructions })) })] : [];
  return { status: "read", complete: true, facts: [index, ...methods, ...payments] };
}
