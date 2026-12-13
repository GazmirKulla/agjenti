import { randomUUID } from "node:crypto";
import { renderPriceSlots, renderProductReferences, UNVERIFIED_SLOTS, type ReferenceProduct } from "@/lib/products/entity-bridge";
import type { CatalogPresentation, Snapshot } from "./contracts";
import { digest } from "./definition";

const trailingTitle = /\n\n\[\[\s*product\s*:\s*([^\]\[\s]+)\s*\]\]\s*$/;

export function renderCatalogSlots(reply: string, products: readonly ReferenceProduct[], services: readonly ReferenceProduct[]) {
  const laidOut = reply;
  // Older compositions can end with a second slot used solely as a photo title.
  // A detached duplicate is not part of the text or the customer-visible entity order.
  const title = laidOut.match(trailingTitle);
  const titled = title ? products.find(p => p.id === title[1]) : undefined;
  const repeatsTitle = titled && laidOut.slice(0, title!.index).match(new RegExp(`\\[\\[\\s*product\\s*:\\s*${titled.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]\\]`));
  const body = repeatsTitle ? laidOut.slice(0, title!.index) : laidOut;
  const product = renderProductReferences(body, products, "product");
  const service = renderProductReferences(product.reply, services, "service");
  const mixed = product.presentedProducts.length > 0 && service.presentedProducts.length > 0;
  const rendered = renderPriceSlots(service.reply, [...products, ...services]);
  return {
    reply: rendered,
    /** A slot named an item or a price the catalog does not have: the text is not for a customer. */
    unverified: Object.values(UNVERIFIED_SLOTS).some(mark => rendered.includes(mark)),
    presented: mixed || !product.presentedProducts.length && !service.presentedProducts.length ? undefined : {
      kind: (product.presentedProducts.length ? "product" : "service") as CatalogPresentation["kind"],
      items: product.presentedProducts.length ? product.presentedProducts : service.presentedProducts,
    },
  };
}

export function catalogPresentationFromReply(
  businessId: string, reply: string, presented: { kind: CatalogPresentation["kind"]; items: readonly ReferenceProduct[] } | undefined, now: number,
): CatalogPresentation | undefined {
  if (!presented?.items.length || presented.items.length > 10) return;
  return {
    businessId, kind: presented.kind, sourceTurn: randomUUID(), expiresAt: now + 15 * 60_000, replyDigest: digest(reply),
    entities: presented.items.map((item, index) => ({ id: item.id, displayOrder: index + 1 })),
  };
}

/** Live ordinals require a confirmed delivery of the same reply; names are never the authority. */
export function visibleCatalogPresentation(state: Snapshot, now: number, deliveredReply?: string | null) {
  const presentation = state.catalogPresentation;
  if (!presentation || presentation.businessId !== state.businessId || !Number.isFinite(presentation.expiresAt) || presentation.expiresAt <= now) return;
  if (!Array.isArray(presentation.entities) || !presentation.entities.length || presentation.entities.length > 10
    || presentation.entities.some((entity, index) => entity.displayOrder !== index + 1 || typeof entity.id !== "string")
    || new Set(presentation.entities.map(entity => entity.id)).size !== presentation.entities.length) return;
  const last = [...(state.history ?? [])].reverse().find(message => message.role === "assistant");
  if (!last || digest(last.content) !== presentation.replyDigest) return;
  if (state.mode === "live" && (!deliveredReply || digest(deliveredReply) !== presentation.replyDigest)) return;
  return presentation;
}
