"use server";
import { requireModuleAllowed } from "@/lib/dashboard/modules/entitlements";

import { decryptSecret } from "@/lib/crypto/tokens";
import { fetchInstagramMedia, productsFromPosts, scanFramesFromPosts } from "@/lib/instagram/media";
import { repairInstagramPhotos } from "./photo-copy";
import { createServiceSupabase } from "@/lib/supabase/service";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { importProductFromUrl } from "./import-url";

export async function previewProductFromUrl(slug: string, form: FormData) {
  const user = await getSessionUser();
  if (!user) return { error: "Sesioni ka skaduar. Hyr përsëri." };
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return { error: "Nuk ke qasje në këtë biznes." };
  try { await requireModuleAllowed(access.business.id, "products"); }
  catch { return { error: "Moduli Produkte nuk lejohet ose lejet nuk u verifikuan." }; }

  const result = await importProductFromUrl(String(form.get("source_url") ?? ""));
  if ("error" in result) return { error: result.error };
  return { product: result.product, success: result.note };
}

export async function scanInstagramProducts(slug: string) {
  const user = await getSessionUser();
  if (!user) return { error: "Sesioni ka skaduar. Hyr përsëri." };
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return { error: "Nuk ke qasje në këtë biznes." };
  try { await requireModuleAllowed(access.business.id, "products"); }
  catch { return { error: "Moduli Produkte nuk lejohet ose lejet nuk u verifikuan." }; }

  const { data: conn, error } = await createServiceSupabase()
    .from("instagram_connections")
    .select("access_token_ciphertext, status, expires_at")
    .eq("business_id", access.business.id)
    .neq("status", "disconnected")
    .maybeSingle();
  if (error) return { error: "Lidhja e Instagram nuk u lexua." };
  if (!conn || conn.status !== "connected") {
    return { error: "Llogaria e Instagram nuk është e lidhur." };
  }
  if (conn.expires_at) {
    const expires = Date.parse(conn.expires_at);
    if (Number.isFinite(expires) && expires < Date.now()) {
      return { error: "Lidhja e Instagram ka skaduar. Lidhe përsëri llogarinë." };
    }
  }

  let token = "";
  try {
    token = decryptSecret(conn.access_token_ciphertext);
  } catch {
    return { error: "Lidhja e Instagram nuk lexohet. Lidhe përsëri llogarinë." };
  }

  const media = await fetchInstagramMedia(token);
  if ("error" in media) return media;
  if (!media.posts.length) return { error: "Nuk u gjetën postime në këtë llogari." };

  // Products already imported from these posts get their current photo, kept in storage (Instagram links expire).
  const repaired = await repairInstagramPhotos(access.business.id, media.posts).catch(() => 0);
  const photosNote = repaired ? ` ${repaired === 1 ? "1 foto produkti u rifreskua" : `${repaired} foto produktesh u rifreskuan`} nga Instagram-i.` : "";
  const frames = scanFramesFromPosts(media.posts).slice(0, 100);
  const products = productsFromPosts(media.posts).slice(0, 100);
  const scope = media.truncated
    ? `U lexuan ${frames.length} postime më të reja`
    : `U lexuan ${frames.length} postime`;
  if (!products.length) {
    return {
      frames,
      error: `${scope}, por asnjë nuk kishte çmim në tekst (p.sh. 790 Lekë).${photosNote}`,
    };
  }

  const found = products.length === 1 ? "1 duket si produkt me çmim" : `${products.length} duken si produkte me çmim`;
  return {
    frames,
    products,
    success: `${scope}. ${found}. Kontrolloje listën, pastaj ruaji.${photosNote}`,
  };
}
