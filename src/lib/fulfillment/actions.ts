"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { storeFulfillment } from "@/lib/settings/store";

/** Owner or platform administrator: the business's delivery and payment (Cilësimet → Dorëzimi dhe pagesa), as one whole. */
export async function saveFulfillment(slug: string, configJson: string) {
  const user = await getSessionUser();
  const access = user ? await requireBusinessAccess(user.id, slug) : null;
  if (!user || !access) return { error: "Nuk ke qasje në këtë biznes." };
  let raw: unknown;
  try { raw = JSON.parse(configJson); } catch { return { error: "Konfigurimi nuk është i vlefshëm." }; }
  const saved = await storeFulfillment(access.business.id, user.id, raw);
  if ("error" in saved) return saved;
  revalidatePath(`/b/${access.business.slug}`, "layout");
  return saved;
}
