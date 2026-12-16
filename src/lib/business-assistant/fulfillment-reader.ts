import { fromWebsite, fulfillmentRevision, readFulfillmentConfig, readOrdersWebsite } from "@/lib/fulfillment/config";
import type { ReaderOutput } from "./readers";

/**
 * The fulfillment reader (P0.4): the business's delivery and payment configuration as stored now (Porositë → Cilësimet →
 * Dorëzimi dhe pagesa), with every method's and payment's id and the configuration's revision, so a fulfillment.manage
 * proposal starts from what is stored and names it (base_revision). It also answers what delivery costs and how
 * customers pay. Who manages it: the business's website when its orders or methods come from there (then the Assistant
 * does not change it). Only configuration: no order, customer or credential. Nothing is written.
 */
const text = (value: string | null | undefined, max: number) => value ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : null;

export async function readFulfillmentFacts(scope: { businessId: string; slug: string }): Promise<ReaderOutput> {
  const [config, website] = await Promise.all([readFulfillmentConfig(scope.businessId), readOrdersWebsite(scope.businessId)]);
  const managedBy = website || fromWebsite(config) ? "website" : "agjenti";
  const methods = config.methods.map(m => ({ id: m.id, kind: m.kind, label: m.label, active: m.isActive, feeMode: m.feeMode, flatFee: m.flatFee, freeAbove: m.freeAbove,
    feeCurrency: m.feeCurrency ?? "ALL", ...(m.otherFees ? { otherFees: m.otherFees } : {}), eta: text(m.eta, 120), notes: text(m.notes, 200),
    customerFields: m.customerFields, paymentIds: m.paymentIds,
    zones: m.zones.map(z => ({ id: z.id, ...(z.area ? { area: z.area } : { label: z.label }), fee: z.fee, ...(z.isFallback ? { isFallback: true } : {}), ...(z.eta ? { eta: text(z.eta, 120) } : {}), ...(z.otherFees ? { otherFees: z.otherFees } : {}) })) }));
  const payments = config.payments.map(p => ({ id: p.id, kind: p.kind, label: p.label, active: p.isActive, instructions: text(p.instructions, 200) }));
  return { status: "read", complete: true, facts: [{ class: "verified", standing: "current", at: null,
    cite: { type: "settings", id: "fulfillment", label: "Dorëzimi dhe pagesa", href: `/b/${encodeURIComponent(scope.slug)}/orders/settings` },
    values: { managedBy, ...(website ? { ordersWebsite: website } : {}), revision: fulfillmentRevision(config), ...(config.origin ? { origin: config.origin } : {}), methods, payments } }] };
}
