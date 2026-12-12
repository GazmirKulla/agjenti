/**
 * The product's own photo as its record holds it, for the presentation only (ReaderOutput.media, never sent to the
 * model). The record is read for this business, so the link is the one the product page shows: the platform's photo
 * storage under this business's own folder, or an outside https link the photo copy kept when it could not copy it
 * (products/photo-copy.ts). Another business's storage folder, any other scheme, a malformed or over-long link: none.
 * Nothing is fetched here; the browser loads it, and a link that fails shows the initials.
 */
export function productImage(url: unknown, businessId: string, base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""): string | null {
  if (typeof url !== "string" || url.length > 300) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  if (parsed.toString() !== url) return null;
  // Storage of the platform (or any storage service with the same layout): only this business's own public folder,
  // and only on the platform's own host; a signed link, another bucket or another business's folder is never shown.
  if (parsed.pathname.includes("/storage/v1/object/")) {
    const own = base ? `${base.replace(/\/$/, "")}/storage/v1/object/public/product-images/${businessId}/` : null;
    return own && url.startsWith(own) && !url.slice(own.length).includes("..") ? url : null;
  }
  return url;
}
