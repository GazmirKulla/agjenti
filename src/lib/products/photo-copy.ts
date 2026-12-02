import { createHash } from "node:crypto";
import { readPublicFile } from "@/lib/business-assistant/public-page";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { PRODUCT_PHOTO_BUCKET, photoType, productPhotoMimes } from "./photo-types";

const MAX_BYTES = 5 * 1024 * 1024;
const CAPABILITY = "system.product_photo";

/** A link to a photo already in the platform's own product photo storage. */
export function storedPhoto(url: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  return Boolean(base) && url.startsWith(`${base}/storage/v1/object/public/${PRODUCT_PHOTO_BUCKET}/`);
}

export type PhotoDeps = { read?: typeof readPublicFile; upload?: (path: string, bytes: Uint8Array, mime: string) => Promise<string>; record?: typeof recordSystem };

async function uploadPhoto(path: string, bytes: Uint8Array, mime: string) {
  const db = createServiceSupabase();
  const upload = await db.storage.from(PRODUCT_PHOTO_BUCKET).upload(path, bytes, { contentType: mime, cacheControl: "31536000", upsert: true });
  if (upload.error) throw new Error("upload_failed");
  return db.storage.from(PRODUCT_PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

/**
 * A product photo from outside (an Instagram post, a website, a CSV, a linked catalog) kept in the platform's own
 * storage, so its link does not expire the way an Instagram address does and the Agent can still send it. Read
 * through the public-address checks, at most 5 MB, a JPG, PNG or WebP by its bytes; named by its content, so the
 * same photo is stored once. When anything fails the original link is kept and the failure is recorded.
 */
export async function keepProductPhoto(businessId: string, url: string | null | undefined, deps: PhotoDeps = {}): Promise<string | null> {
  const link = url?.trim();
  if (!link) return url ?? null;
  if (storedPhoto(link) || !/^https?:\/\//i.test(link)) return link;
  const record = deps.record ?? recordSystem;
  try {
    const { bytes } = await (deps.read ?? readPublicFile)(link, MAX_BYTES);
    const type = photoType(bytes);
    if (!type || !productPhotoMimes.includes(type.mime)) throw new Error("not_a_photo");
    const path = `${businessId}/${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${type.ext}`;
    const stored = await (deps.upload ?? uploadPhoto)(path, bytes, type.mime);
    await record(CAPABILITY, "stored", { businessId }).catch(() => undefined);
    return stored;
  } catch (error) {
    await record(CAPABILITY, "kept_original", { businessId, reason: stepFailure(CAPABILITY, "copy", error) }).catch(() => undefined);
    return link;
  }
}

/** The same for several photos, a few at a time, in the order given. */
export async function keepProductPhotos(businessId: string, urls: readonly (string | null | undefined)[], deps: PhotoDeps = {}): Promise<(string | null)[]> {
  const result: (string | null)[] = new Array(urls.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, async () => {
    while (next < urls.length) { const index = next++; result[index] = await keepProductPhoto(businessId, urls[index], deps); }
  }));
  return result;
}

/**
 * Products already imported from these Instagram posts whose photo is not in the platform's storage (an Instagram
 * address that expires) get the post's current photo, kept in storage. Only the photo changes, and only while it is
 * still the one read here; the owner's name, description and price stay. Returns how many photos were repaired.
 */
export async function repairInstagramPhotos(businessId: string, posts: readonly { id: string; imageUrl: string | null }[], deps: PhotoDeps = {}): Promise<number> {
  const fresh = new Map(posts.flatMap(post => post.imageUrl ? [[`ig:${post.id}`, post.imageUrl] as const] : []));
  if (!fresh.size) return 0;
  const db = createServiceSupabase();
  const { data, error } = await db.from("products").select("id,external_id,image_url").eq("business_id", businessId).in("external_id", [...fresh.keys()]);
  if (error) return 0;
  const stale = (data ?? []).filter(row => row.external_id && !(row.image_url && storedPhoto(row.image_url)));
  const photos = await keepProductPhotos(businessId, stale.map(row => fresh.get(row.external_id!)!), deps);
  let repaired = 0;
  for (const [index, row] of stale.entries()) {
    const photo = photos[index];
    if (!photo || !storedPhoto(photo)) continue;
    let update = db.from("products").update({ image_url: photo }).eq("id", row.id).eq("business_id", businessId);
    update = row.image_url ? update.eq("image_url", row.image_url) : update.is("image_url", null);
    const { error: writeError } = await update;
    if (!writeError) repaired++;
  }
  return repaired;
}
