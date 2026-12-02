"use server";
import { randomUUID } from "node:crypto";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { createServiceSupabase } from "@/lib/supabase/service";
import { PRODUCT_PHOTO_BUCKET as BUCKET, photoType, productPhotoMimes } from "./photo-types";

/** Server actions accept 2 MB bodies; the form shrinks photos before sending. */
const MAX_BYTES = 1_900_000;
/**
 * Stores a product photo under the business's folder and returns its public link, which the
 * form puts in image_url. The product itself is saved only when the form is saved.
 */
export async function uploadProductImage(slug: string, formData: FormData): Promise<{ url: string } | { error: string }> {
  let businessId: string;
  try { businessId = (await manualCommandActor(slug)).business.id; }
  catch (error) { return { error: (error as Error).message }; }
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Zgjidh një foto." };
  if (!productPhotoMimes.includes(file.type)) return { error: "Fotoja duhet të jetë JPG, PNG ose WebP." };
  if (file.size > MAX_BYTES) return { error: "Fotoja është shumë e madhe. Provo një foto më të vogël." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = photoType(bytes);
  if (type?.mime !== file.type) return { error: "Skedari nuk është foto e vlefshme." };
  const db = createServiceSupabase();
  const path = `${businessId}/${randomUUID()}.${type.ext}`;
  let upload = await db.storage.from(BUCKET).upload(path, bytes, { contentType: file.type, cacheControl: "31536000", upsert: false });
  if (upload.error && (await db.storage.getBucket(BUCKET)).error) {
    // Before the migration runs: the same public bucket it creates.
    await db.storage.createBucket(BUCKET, { public: true, fileSizeLimit: 5242880, allowedMimeTypes: productPhotoMimes });
    upload = await db.storage.from(BUCKET).upload(path, bytes, { contentType: file.type, cacheControl: "31536000", upsert: false });
  }
  if (upload.error) return { error: "Fotoja nuk u ngarkua. Provo përsëri." };
  return { url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl };
}
