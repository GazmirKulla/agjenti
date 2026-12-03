import { randomUUID } from "node:crypto";
import { renderPriceSlots, renderProductReferences, type ReferenceProduct } from "@/lib/products/entity-bridge";
import type { CatalogPresentation, Snapshot } from "./contracts";
import { digest } from "./definition";

/** A product slot standing after a finished sentence at the end of a line is the title of the photo that follows the
 * reply: it goes on its own paragraph instead of running on after the sentence. Layout only, never meaning. */
export function separatePhotoTitles(reply: string) {
  return reply.replace(/([.!?…:])[ \t]+(\[\[\s*product\s*:[^\]\[\s]+\s*\]\])[ \t]*(?=\n|$)/g, "$1\n\n$2");
}

const trailingTitle = /\n\n\[\[\s*product\s*:\s*([^\]\[\s]+)\s*\]\]\s*$/;

export function renderCatalogSlots(reply: string, products: readonly ReferenceProduct[], services: readonly ReferenceProduct[]) {
  const laidOut = separatePhotoTitles(reply);
  // The photo title repeats a product the reply already presented: it is the name over its photo, not a second
  // mention, so it leaves the presented list (and its order) as it is.
  const title = laidOut.match(trailingTitle);
  const titled = title ? products.find(p => p.id === title[1]) : undefined;
  const repeatsTitle = titled && laidOut.slice(0, title!.index).match(new RegExp(`\\[\\[\\s*product\\s*:\\s*${titled.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]\\]`));
  const body = repeatsTitle ? laidOut.slice(0, title!.index) : laidOut;
  const rendered = renderProductReferences(body, products, "product");
  const product = repeatsTitle ? { ...rendered, reply: `${rendered.reply}\n\n${titled!.name}` } : rendered;
  const service = renderProductReferences(product.reply, services, "service");
  const mixed = product.presentedProducts.length > 0 && service.presentedProducts.length > 0;
  return {
    reply: renderPriceSlots(service.reply, [...products, ...services]),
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
