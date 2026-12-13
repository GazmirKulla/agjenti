/**
 * How a product is sold, one choice for the whole business that a product may replace: ordered in the conversation, on
 * the business's website, in its shop, or with an offer the staff make. One primary way, the one the agent leads to,
 * and an optional second one. Without a choice (null) nothing is stated and the product is ordered as before.
 *
 * Whether the agent may take an order follows from it in the database: the trigger of
 * 20261227120000_product_selling.sql keeps products.agent_orders in step, and every order check already reads that.
 */
export const sellingModes = ["chat", "website", "shop", "quote"] as const;
export type SellingMode = typeof sellingModes[number];
export type Selling = { primary: SellingMode; secondary: SellingMode | null;
  /** Where the customer buys on the website; null: the website of the business's public profile. */
  link: string | null };
/** A product's own choice: no primary follows the business, and link may still be the product's own page. */
export type ProductSelling = { primary: SellingMode | null; secondary: SellingMode | null; link: string | null };

export const sellingLabels: Record<SellingMode, { label: string; hint: string }> = {
  chat: { label: "Në bisedë", hint: "Agjenti merr porosinë dhe e konfirmon me klientin." },
  website: { label: "Te faqja", hint: "Agjenti shpjegon dhe jep linkun; klienti porosit vetë." },
  shop: { label: "Në dyqan", hint: "Agjenti shpjegon dhe e fton klientin me adresën dhe orarin." },
  quote: { label: "Me ofertë", hint: "Kur klienti e do, Agjenti ia kalon bisedën stafit, që jep ofertën." },
};
export const SELLING_LINK_MAX = 500;

const mode = (value: unknown): SellingMode | null => sellingModes.includes(value as SellingMode) ? value as SellingMode : null;
const stored = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
function webLink(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > SELLING_LINK_MAX) return null;
  try { const url = new URL(value.trim()); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}

export function readProductSelling(value: unknown): ProductSelling | null {
  const raw = stored(value);
  if (!raw) return null;
  const primary = mode(raw.primary), link = webLink(raw.link), second = mode(raw.secondary);
  return primary || link ? { primary, secondary: primary && second !== primary ? second : null, link } : null;
}
export function readSelling(value: unknown): Selling | null {
  const read = readProductSelling(value);
  return read?.primary ? { ...read, primary: read.primary } : null;
}

/** The way a product is sold: its own, else the business's; its own link wins. Null while neither says it. */
export function effectiveSelling(product: ProductSelling | null, business: Selling | null): Selling | null {
  const base = product?.primary ? { primary: product.primary, secondary: product.secondary } : business ? { primary: business.primary, secondary: business.secondary } : null;
  return base ? { ...base, link: product?.link ?? business?.link ?? null } : null;
}
export const sellsBy = (selling: Pick<Selling, "primary" | "secondary"> | null, way: SellingMode) => selling?.primary === way || selling?.secondary === way;

export const sellingText = (selling: Pick<Selling, "primary" | "secondary"> | null) => selling
  ? `${sellingLabels[selling.primary].label}${selling.secondary ? `, edhe ${sellingLabels[selling.secondary].label.toLowerCase()}` : ""}` : "Nuk është caktuar";

/** Checks what the owner sent. An empty primary clears the choice (for a product: it follows the business). */
export function parseSelling(input: { primary?: unknown; secondary?: unknown; link?: unknown }, scope: "business" | "product"): { selling: ProductSelling | null } | { error: string } {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : value ?? "";
  const primaryRaw = text(input.primary), secondaryRaw = text(input.secondary), linkRaw = text(input.link);
  const primary = mode(primaryRaw), secondary = mode(secondaryRaw);
  if (primaryRaw !== "" && !primary || secondaryRaw !== "" && !secondary) return { error: "Zgjidh mënyrën e shitjes nga lista." };
  if (secondary && !primary) return { error: "Zgjidh fillimisht mënyrën kryesore të shitjes." };
  if (secondary && secondary === primary) return { error: "Mënyra e dytë duhet të jetë ndryshe nga kryesorja." };
  const link = webLink(linkRaw);
  if (linkRaw !== "" && !link) return { error: "Linku duhet të jetë një adresë e plotë, p.sh. https://dyqani.al/produkti." };
  // The business's link means something only with the website; a product's also when the business sells there.
  const kept = scope === "product" && !primary || sellsBy(primary ? { primary, secondary } : null, "website") ? link : null;
  return { selling: primary || kept ? { primary, secondary, link: kept } : null };
}
