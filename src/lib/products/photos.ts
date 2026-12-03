/**
 * A product's photos in order, each with its own title (products.photos). The first is the cover: the database
 * keeps image_url equal to its link, so whatever reads image_url sees the cover (see
 * 20261203160000_product_photo_gallery.sql).
 */
export type ProductPhoto = { url: string; title: string };

export const MAX_PRODUCT_PHOTOS = 12;
export const MAX_PHOTO_TITLE = 120;

/** The gallery sent by the product form (photos_json), checked the way the database checks it. */
export function parseProductPhotos(raw: unknown): { photos: ProductPhoto[] } | { error: string } {
  let value: unknown;
  try { value = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return { error: "Fotot nuk janë të vlefshme." }; }
  if (!Array.isArray(value)) return { error: "Fotot nuk janë të vlefshme." };
  if (value.length > MAX_PRODUCT_PHOTOS) return { error: `Një produkt mund të ketë deri në ${MAX_PRODUCT_PHOTOS} foto.` };
  const photos: ProductPhoto[] = [];
  for (const item of value) {
    const row = item && typeof item === "object" ? item as { url?: unknown; title?: unknown } : {};
    const link = typeof row.url === "string" ? row.url.trim() : "";
    let url: URL;
    try { url = new URL(link); } catch { return { error: "URL e një fotoje nuk është e vlefshme." }; }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.toString().length > 2000)
      return { error: "URL e fotos duhet të fillojë me http ose https." };
    const title = typeof row.title === "string" ? row.title.trim().replace(/\s+/g, " ") : "";
    if (title.length > MAX_PHOTO_TITLE) return { error: `Titulli i fotos duhet të ketë deri në ${MAX_PHOTO_TITLE} shkronja.` };
    if (photos.some(photo => photo.url === url.toString())) continue;
    photos.push({ url: url.toString(), title });
  }
  return { photos };
}

/** The photos of a stored product: its gallery, or its single photo for a row read without the gallery. */
export function productPhotos(row: { photos?: unknown; image_url?: string | null }): ProductPhoto[] {
  const stored = Array.isArray(row.photos) ? row.photos.filter((item): item is ProductPhoto => Boolean(item) && typeof item === "object"
    && typeof (item as ProductPhoto).url === "string" && typeof (item as ProductPhoto).title === "string") : [];
  if (stored.length) return stored;
  const cover = row.image_url?.trim();
  return cover && /^https?:\/\//i.test(cover) ? [{ url: cover, title: "" }] : [];
}
